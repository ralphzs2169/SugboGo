import json
import math
import time

import requests
from dataclasses import replace
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.gis.geos import LineString, MultiPolygon, Point, Polygon
from django.core import signing
from django.core.cache import cache
from django.db import connection
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient
from rest_framework.throttling import ScopedRateThrottle

from apps.explorer_operations.explore_businesses.services import experimental_itinerary_service as service
from apps.business.models import ServiceableBoundary
from apps.shared.services.google_maps_service import GoogleMapsService, GoogleNearbyLandmark
from apps.shared.services.google_polyline import encode_polyline
from apps.shared.services.google_routes_service import GoogleWalkingResult, GoogleWalkingRoute, GoogleWalkingStatus
from apps.transit.constants import (
    BOARDING_WAIT_MINUTES,
    RIDE_COST_PER_METER,
    RIDE_METERS_PER_MINUTE,
    TRANSFER_MINUTES,
    TRANSFER_PENALTY_METERS,
)
from apps.transit.services.place_name_service import Place, PlaceIndex, RideLandmarkPlace
from apps.transit.models import JeepneyRoute, JeepneyRouteVariant, RouteTransitPoint, TransitPoint
from apps.transit.services.coordinate_journey_service import CoordinateJourneyService
from apps.transit.services.direct_journey_service import DirectJourneyService
from apps.transit.services.pedestrian_access_service import AccessUse
from apps.transit.services.walking_network_generation_service import build_network
from apps.transit.services.route_connection_service import RouteConnectionBudgetExceeded, RouteConnectionService
from apps.users.models import User


def use_places(test, *, corners=(), landmarks=(), ride_landmarks=()):
    """Replace the bundled street corners and landmarks for one test."""
    indexes = tuple(
        PlaceIndex(Place(*row) for row in rows)
        for rows in (corners, landmarks)
    )
    for module in ("place_name_service", "named_spot_service", "ride_landmark_service"):
        test.enterContext(patch(
            f"apps.transit.services.{module}.place_indexes",
            return_value=indexes,
        ))
    test.enterContext(patch(
        "apps.transit.services.ride_landmark_service.ride_landmark_places",
        return_value=tuple(RideLandmarkPlace(*row) for row in ride_landmarks),
    ))


@override_settings(
    EXPERIMENTAL_ITINERARIES_ENABLED=True,
    EXPERIMENTAL_ITINERARY_DEVELOPMENT_GRAPH_ENABLED=False,
    EXPERIMENTAL_ITINERARY_ACCESS_EVIDENCE="[]",
    EXPERIMENTAL_ITINERARY_ROUTE_EVIDENCE="[]",
)
class ExperimentalItineraryViewTests(TestCase):
    def setUp(self):
        # Request counts are kept between tests and would reach the general rate limit.
        cache.clear()
        self.enterContext(patch.object(ScopedRateThrottle, "THROTTLE_RATES", {
            "experimental_itinerary_search": "100/min",
            "experimental_itinerary_detail": "100/min",
            "experimental_itinerary_walk": "100/min",
        }))
        self.client = APIClient()
        self.client.force_authenticate(self._user())
        self.base = "/api/explorer/explore/businesses/21/itineraries/v1/"
        self.origin = Point(123.901, 10.310, srid=4326)
        ServiceableBoundary.objects.create(
            SBND_NAME="Cebu City",
            SBND_PSGC_CODE="072217000",
            SBND_BOUNDARY=MultiPolygon(Polygon.from_bbox((123, 10, 124, 11)), srid=4326),
        )
        self.variants = [
            self._variant("A", (123.900, 10.310), (123.920, 10.310)),
            self._variant("B", (123.920, 10.310), (123.920, 10.330)),
            self._variant("C", (123.920, 10.330), (123.940, 10.330)),
        ]
        self.destination = self.enterContext(patch.object(DirectJourneyService, "_get_destination_context"))
        self.destination.return_value = (Point(123.938, 10.330, srid=4326), 100)
        self.provider = self.enterContext(patch(
            "apps.shared.services.google_routes_service.GoogleRoutesService.compute_walking_route",
            side_effect=self._mapped_walk,
        ))
        self.places = self.enterContext(patch(
            "apps.shared.services.google_maps_service.GoogleMapsService.search_transit_landmark",
            return_value=GoogleNearbyLandmark(
                place_id="fixture-place",
                name="Synthetic landmark",
                address="Fixture street",
                latitude=10.310,
                longitude=123.901,
                distance_meters=10,
                attributions=(("Fixture provider", "https://example.com/provider"),),
            ),
        ))
        # Fixture routes cross real Cebu streets, so tests choose their own places.
        use_places(self)
        # The same applies to walks, which are estimates unless a test adds streets.
        self.network = self.enterContext(patch.object(service, "walking_network"))
        self.network.return_value.reach.return_value = None
        self.enterContext(patch("requests.Session.request", side_effect=AssertionError("Network requests are forbidden.")))
        self.enterContext(patch.object(
            service,
            "EVALUATION_LIMITS",
            replace(service.EVALUATION_LIMITS, provider_request_window_seconds=None),
        ))

    def _user(self, pk=501, role=User.UserRole.EXPLORER):
        return SimpleNamespace(pk=pk, is_active=True, is_authenticated=True, USER_ROLE=role)

    def _variant(
        self,
        code,
        start,
        end,
        *,
        with_memberships=True,
    ):
        route = JeepneyRoute.objects.create(JRT_CODE=code)
        origin = TransitPoint.objects.create(TRPT_NAME=f"{code} start", TRPT_POINT=Point(*start, srid=4326))
        destination = TransitPoint.objects.create(TRPT_NAME=f"{code} end", TRPT_POINT=Point(*end, srid=4326))
        variant = JeepneyRouteVariant.objects.create(
            JRT_ID=route,
            JRV_ORIGIN_ID=origin,
            JRV_DESTINATION_ID=destination,
            JRV_GEOMETRY=LineString(start, end, srid=4326),
        )
        if with_memberships:
            RouteTransitPoint.objects.bulk_create([
                RouteTransitPoint(JRV_ID=variant, TRPT_ID=origin, RVTP_SEQUENCE=1),
                RouteTransitPoint(JRV_ID=variant, TRPT_ID=destination, RVTP_SEQUENCE=2),
            ])
        return variant

    def _mapped_walk(self, **kwargs):
        origin = (kwargs["origin_latitude"], kwargs["origin_longitude"])
        destination = (kwargs["destination_latitude"], kwargs["destination_longitude"])
        return GoogleWalkingResult(
            GoogleWalkingStatus.AVAILABLE,
            GoogleWalkingRoute(
                distance_meters=100,
                duration_seconds=80,
                encoded_polyline="provider-polyline",
                start_location=origin,
                end_location=destination,
                warnings=("Mocked Google walking warning",),
            ),
        )

    def _search(self, **overrides):
        return self.client.post(
            self.base + "search/",
            {"latitude": self.origin.y, "longitude": self.origin.x, "max_transfers": 2, **overrides},
            format="json",
        )

    def _detail(self, selection):
        return self.client.post(self.base + "detail/", {"selection": selection}, format="json")

    def _walk(self, token, base=None):
        return self.client.post((base or self.base) + "walk/", {"walk": token}, format="json")

    def _opened_walks(self):
        detail = self._detail(self._search().data["data"]["options"][0]["selection"]).data["data"]
        return [
            detail["access_walk"],
            *(transfer["walk"] for transfer in detail["transfers"]),
            detail["egress_walk"],
        ]

    def test_walk_estimates_are_part_of_the_trip_time(self):
        detail = self._detail(self._search().data["data"]["options"][0]["selection"]).data["data"]
        walks = [detail["access_walk"], *(item["walk"] for item in detail["transfers"]), detail["egress_walk"]]
        minutes = (
            sum(walk["estimated_minutes"] for walk in walks)
            + detail["totals"]["ride_distance_meters"] / RIDE_METERS_PER_MINUTE
            + len(detail["transfers"]) * TRANSFER_MINUTES
            + BOARDING_WAIT_MINUTES
        )
        self.assertAlmostEqual(detail["totals"]["estimated_minutes"], minutes, delta=1)

    def test_walk_returns_one_google_path_for_the_signed_endpoints(self):
        walks = self._opened_walks()
        self.assertEqual(len(walks), 4)
        self.provider.assert_not_called()
        for walk in walks:
            self.provider.reset_mock()
            response = self._walk(walk["path_token"])
            self.assertEqual(response.status_code, 200, response.data)
            self.assertIn("no-store", response.headers["Cache-Control"])
            self.assertEqual(response.data["data"], {
                "status": "available",
                "distance_meters": 100,
                "duration_seconds": 80,
                "encoded_polyline": "provider-polyline",
                "warnings": ["Mocked Google walking warning"],
            })
            self.provider.assert_called_once_with(
                origin_latitude=walk["from"]["latitude"],
                origin_longitude=walk["from"]["longitude"],
                destination_latitude=walk["to"]["latitude"],
                destination_longitude=walk["to"]["longitude"],
            )

    def test_walk_hides_an_unsuitable_or_failed_path(self):
        token = self._opened_walks()[-1]["path_token"]
        route = self._mapped_walk(
            origin_latitude=10.0,
            origin_longitude=123.0,
            destination_latitude=10.1,
            destination_longitude=123.1,
        ).route
        self.provider.side_effect = None
        for status, path in (
            (GoogleWalkingStatus.UNSUITABLE_ENDPOINTS, route),
            (GoogleWalkingStatus.NO_ROUTE, None),
            (GoogleWalkingStatus.QUOTA_OR_BILLING, None),
        ):
            with self.subTest(status=status):
                self.provider.return_value = GoogleWalkingResult(status, path)
                response = self._walk(token)
                self.assertEqual(response.status_code, 200, response.data)
                self.assertEqual(response.data["data"], {
                    "status": status,
                    "distance_meters": None,
                    "duration_seconds": None,
                    "encoded_polyline": None,
                    "warnings": [],
                })

    def test_walk_rejects_foreign_changed_and_expired_tokens_before_calling_google(self):
        token = self._opened_walks()[0]["path_token"]
        selection = self._search().data["data"]["options"][0]["selection"]
        other_business = self.base.replace("/21/", "/22/")
        self.assertEqual(self._walk(token, base=other_business).status_code, 404)
        self.assertEqual(self._walk(token + "x").status_code, 404)
        self.assertEqual(self._walk(selection).status_code, 404)
        self.assertEqual(self._walk("").status_code, 400)
        with patch.object(service, "WALK_MAX_AGE_SECONDS", -1):
            self.assertEqual(self._walk(token).status_code, 410)
        self.client.force_authenticate(self._user(pk=502))
        self.assertEqual(self._walk(token).status_code, 404)
        self.client.force_authenticate(None)
        self.assertEqual(self._walk(token).status_code, 401)
        self.client.force_authenticate(self._user())
        with override_settings(EXPERIMENTAL_ITINERARIES_ENABLED=False):
            self.assertEqual(self._walk(token).status_code, 404)
        self.provider.assert_not_called()

    def _use_streets(self, *lines, highway="residential"):
        """Replace the bundled walking network with these streets, which join at equal points."""
        self.network.return_value = build_network([
            {
                "type": "way",
                "id": index,
                "nodes": [hash(point) for point in line],
                "geometry": [{"lon": longitude, "lat": latitude} for longitude, latitude in line],
                "tags": {"highway": highway},
            }
            for index, line in enumerate(lines)
        ])

    def test_spots_follow_the_real_walk_and_arrive_with_its_path(self):
        # Each side street meets the route 0.004 degrees from the spot that is closest in a straight line.
        use_places(self, corners=[(123.908, 10.310, "Passed St. corner A St.")])
        origin, destination = (123.904, 10.308), (123.918, 10.308)
        first, last = (123.908, 10.310), (123.914, 10.310)
        access = [origin, (123.908, 10.308), first]
        egress = [last, (123.914, 10.308), destination]
        self._use_streets([(123.900, 10.310), first, last, (123.920, 10.310)], access, egress)
        self._variant("A2", (123.900, 10.31001), (123.920, 10.31001))
        self.origin = Point(*origin, srid=4326)
        self.destination.return_value = (Point(*destination, srid=4326), 100)
        (option,) = self._search(max_transfers=0).data["data"]["options"]
        detail = self._detail(option["selection"]).data["data"]
        (ride,) = detail["ride_legs"]
        self.assertAlmostEqual(ride["boarding"]["route_position"]["longitude"], first[0], places=4)
        self.assertAlmostEqual(ride["alighting"]["route_position"]["longitude"], last[0], places=4)
        self.assertEqual(ride["boarding"]["spot_name"]["corner"], "Passed St. corner A St.")
        self.assertEqual({ride["route_code"], *ride["alternative_route_codes"]}, {"A", "A2"})
        for walk in (detail["access_walk"], detail["egress_walk"]):
            # Spots are compared every 5 meters.
            self.assertAlmostEqual(walk["walking_distance_meters"], 660, delta=6)
            self.assertAlmostEqual(walk["estimated_minutes"], 8.8, delta=0.1)
            self.assertEqual(walk["path"]["status"], "available")
            self.assertEqual(walk["path"]["distance_meters"], round(walk["walking_distance_meters"]))
            self.assertAlmostEqual(walk["path"]["duration_seconds"], 528, delta=6)
        # Both paths run in walking order: from the origin, and to the destination.
        self.assertTrue(detail["access_walk"]["path"]["encoded_polyline"].startswith(encode_polyline(access[:2])))
        self.assertTrue(detail["egress_walk"]["path"]["encoded_polyline"].endswith(encode_polyline(egress)[-4:]))
        for totals in (option, detail["totals"]):
            self.assertAlmostEqual(totals["walking_distance_meters"], 1320, delta=12)
            self.assertAlmostEqual(totals["estimated_minutes"], 1320 / 75 + 657 / 200 + 5, delta=1)
        self.provider.assert_not_called()

    def test_ranking_uses_real_walks(self):
        # NEAR is closer in a straight line, but its street is only reachable from the far west.
        self._variant("NEAR", (123.898, 10.3065), (123.920, 10.3065))
        origin, destination = (123.904, 10.308), (123.918, 10.308)
        self.origin = Point(*origin, srid=4326)
        self.destination.return_value = (Point(*destination, srid=4326), 100)

        def sequences():
            return [
                option["route_sequence"]
                for option in self._search(max_transfers=0).data["data"]["options"]
            ]
        self.assertEqual(sequences(), [["NEAR"], ["A"]])
        self._use_streets(
            [(123.900, 10.310), (123.904, 10.310), (123.918, 10.310), (123.920, 10.310)],
            [origin, (123.904, 10.310)],
            [origin, (123.898, 10.308), (123.898, 10.3065), (123.918, 10.3065), destination, (123.918, 10.310)],
        )
        self.assertEqual(sequences(), [["A"], ["NEAR"]])

    def test_a_walk_beyond_the_usual_limit_shows_its_real_length(self):
        # The route is 220 meters away, but the only way there goes far around.
        origin = (123.904, 10.308)
        around = [origin, (123.904, 10.297), (123.912, 10.297), (123.912, 10.310)]
        self.origin = Point(*origin, srid=4326)
        self.destination.return_value = (Point(123.918, 10.310, srid=4326), 100)
        self._use_streets(around, [(123.900, 10.310), (123.904, 10.310), (123.912, 10.310), (123.920, 10.310)])
        option = self._search(max_transfers=0).data["data"]["options"][0]
        walk = self._detail(option["selection"]).data["data"]["access_walk"]
        self.assertAlmostEqual(walk["walking_distance_meters"], 4410, delta=25)
        self.assertAlmostEqual(walk["estimated_minutes"], 58.8, delta=0.5)
        self.assertEqual(walk["path"]["distance_meters"], round(walk["walking_distance_meters"]))
        self.provider.assert_not_called()

    def test_a_walk_without_streets_is_estimated_and_left_to_google(self):
        self.origin = Point(123.904, 10.308, srid=4326)
        self.destination.return_value = (Point(123.918, 10.310, srid=4326), 100)
        option = self._search(max_transfers=0).data["data"]["options"][0]
        walk = self._detail(option["selection"]).data["data"]["access_walk"]
        self.assertIsNone(walk["path"])
        self.assertIsNotNone(walk["path_token"])
        self.assertAlmostEqual(
            walk["walking_distance_meters"], walk["straight_line_distance_meters"] * 1.3, places=6,
        )
        self.provider.assert_not_called()

    def test_walking_suggestion_uses_the_real_distance(self):
        origin, destination = (123.904, 10.308), (123.904, 10.3135)
        self.origin = Point(*origin, srid=4326)
        self.destination.return_value = (Point(*destination, srid=4326), 100)
        walking = self._search().data["data"]["walking"]
        self.assertEqual(walking["estimated_minutes"], 11)
        self.assertIsNone(walking["path"])
        line = [origin, (123.908, 10.308), (123.908, 10.3135), destination]
        for highway, uses_footpaths in (("residential", False), ("footway", True)):
            with self.subTest(highway=highway):
                self._use_streets(line, highway=highway)
                walking = self._search().data["data"]["walking"]
                self.assertAlmostEqual(walking["walking_distance_meters"], 1487, delta=5)
                self.assertEqual(walking["estimated_minutes"], 20)
                # The app draws the same path that the time was measured on.
                self.assertEqual(walking["path"]["encoded_polyline"], encode_polyline(line))
                self.assertIs(walking["path"]["uses_footpaths"], uses_footpaths)

    def test_direct_one_and_two_transfer_contracts_use_directional_geometry(self):
        for latitude, longitude, codes in (
            (10.310, 123.917, ["A"]),
            (10.328, 123.920, ["A", "B"]),
            (10.330, 123.938, ["A", "B", "C"]),
        ):
            self.destination.return_value = (Point(longitude, latitude, srid=4326), 100)
            count = len(codes) - 1
            response = self._search(max_transfers=count)
            self.assertEqual(response.status_code, 200, response.data)
            self.assertIn("no-store", response.headers["Cache-Control"])
            search = response.data["data"]
            option = search["options"][0]
            self.assertEqual(option["route_sequence"], codes)
            self.assertEqual(option["transfer_count"], count)
            self.assertFalse(option["passenger_ready"])
            selection = signing.loads(option["selection"], salt=service.SELECTION_SALT)
            self.assertNotIn("provider-polyline", repr(selection))
            response = self._detail(option["selection"])
            self.assertEqual(response.status_code, 200, response.data)
            self.assertIn("no-store", response.headers["Cache-Control"])
            detail = response.data["data"]
            self.assertEqual(detail["origin"], search["origin"])
            self.assertEqual(detail["destination"], search["destination"])
            self.assertEqual([leg["route_code"] for leg in detail["ride_legs"]], codes)
            self.assertEqual(len(detail["transfers"]), count)
            for leg in detail["ride_legs"]:
                self.assertEqual(leg["direction"]["toward"], f'{leg["route_code"]} end')
                self.assertEqual(leg["boarding"]["coordinate_status"], "provisional")
                self.assertLess(leg["boarding"]["route_position"]["fraction"], leg["alighting"]["route_position"]["fraction"])
                self.assertGreaterEqual(len(leg["geometry"]), 2)
            self.assertIsNone(detail["access_walk"]["mapped_distance_meters"])
            self.assertEqual(detail["access_walk"]["status"], "not_evaluated")
            self.assertEqual(detail["guidance_mode"], "geometry")
            self.provider.assert_not_called()
            self.assertEqual(detail["ride_legs"][0]["boarding"]["landmark"]["attributions"][0]["name"], "Fixture provider")

    @override_settings(DEBUG=False)
    def test_non_debug_allows_active_explorers_and_merchants_on_both_endpoints(self):
        self.destination.return_value = (Point(123.917, 10.310, srid=4326), 100)
        for role in (User.UserRole.EXPLORER, User.UserRole.MERCHANT):
            with self.subTest(role=role):
                self.client.force_authenticate(self._user(pk=700, role=role))
                response = self._search(max_transfers=0)
                self.assertEqual(response.status_code, 200, response.data)
                selection = response.data["data"]["options"][0]["selection"]
                detail = self._detail(selection)
                self.assertEqual(detail.status_code, 200, detail.data)

    def test_both_endpoints_require_an_authenticated_active_explorer_or_merchant(self):
        inactive_explorer = self._user()
        inactive_explorer.is_active = False
        inactive_merchant = self._user(role=User.UserRole.MERCHANT)
        inactive_merchant.is_active = False
        for debug in (True, False):
            with self.subTest(debug=debug), override_settings(DEBUG=debug):
                for user, expected in (
                    (None, 401),
                    (inactive_explorer, 403),
                    (inactive_merchant, 403),
                    (self._user(role=User.UserRole.ADMIN), 403),
                ):
                    with self.subTest(user=user):
                        self.client.force_authenticate(user)
                        self.assertEqual(self._search().status_code, expected)
                        self.assertEqual(self._detail("sample").status_code, expected)
        self.provider.assert_not_called()

    def test_feature_switch_disables_both_endpoints_with_and_without_debug(self):
        for debug in (True, False):
            with self.subTest(debug=debug), override_settings(
                DEBUG=debug,
                EXPERIMENTAL_ITINERARIES_ENABLED=False,
            ):
                self.assertEqual(self._search().status_code, 404)
                self.assertEqual(self._detail("sample").status_code, 404)
        self.provider.assert_not_called()

    def test_rejects_bad_inputs_foreign_selections_and_expiration(self):
        for fields in ({"latitude": "NaN"}, {"longitude": 190}, {"max_transfers": 3}):
            response = self._search(**fields)
            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.data["code"], "VALIDATION_ERROR")
        self.assertEqual(self._detail("bad-token").status_code, 404)
        token = self._search().data["data"]["options"][0]["selection"]
        self.client.force_authenticate(self._user(pk=502))
        self.assertEqual(self._detail(token).status_code, 404)
        self.client.force_authenticate(self._user())
        with patch.object(service, "SELECTION_MAX_AGE_SECONDS", -1):
            self.assertEqual(self._detail(token).status_code, 410)
        response = self.client.post(self.base.replace("/21/", "/22/") + "detail/", {"selection": token})
        self.assertEqual(response.status_code, 404)

    def test_selection_stays_open_for_twelve_hours(self):
        token = self._search().data["data"]["options"][0]["selection"]
        searched_at = time.time()
        for hours, status_code in ((11, 200), (13, 410)):
            with self.subTest(hours=hours), patch(
                "django.core.signing.time.time", return_value=searched_at + hours * 60 * 60,
            ):
                self.assertEqual(self._detail(token).status_code, status_code)

    def test_search_uses_a_route_changed_outside_this_process(self):
        """Another server process can change a route without telling this one."""
        self.destination.return_value = (Point(123.917, 10.310, srid=4326), 100)

        def ride():
            option = self._search().data["data"]["options"][0]
            return self._detail(option["selection"]).data["data"]["ride_legs"][0]

        before = ride()
        self.assertEqual(ride()["geometry_revision"], before["geometry_revision"])
        original = self.variants[0].JRV_GEOMETRY
        changes = JeepneyRouteVariant.objects.filter(pk=self.variants[0].pk)
        changes.update(JRV_GEOMETRY=LineString(
            (123.900, 10.310), (123.910, 10.312), (123.920, 10.310), srid=4326,
        ))
        changed = ride()
        self.assertNotEqual(changed["geometry_revision"], before["geometry_revision"])
        self.assertGreater(changed["ride_distance_meters"], before["ride_distance_meters"])
        self.assertIn(10.312, [point["latitude"] for point in changed["geometry"]])
        changes.update(JRV_GEOMETRY=original)
        self.assertEqual(ride()["geometry"], before["geometry"])

    def test_bulk_geometry_change_and_destination_move_make_selection_stale(self):
        token = self._search().data["data"]["options"][0]["selection"]
        with patch.object(self.destination, "return_value", (Point(123.939, 10.330, srid=4326), 100)):
            self.assertEqual(self._detail(token).status_code, 409)
        JeepneyRouteVariant.objects.filter(pk=self.variants[1].pk).update(JRV_GEOMETRY=LineString(
            (123.920, 10.310),
            (123.921, 10.320),
            (123.920, 10.330),
            srid=4326,
        ))
        self.provider.reset_mock()
        response = self._detail(token)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["code"], "STALE_ITINERARY")
        self.provider.assert_not_called()

    def test_forward_route_with_no_memberships_is_eligible_on_search_and_detail(self):
        variant = self._variant(
            "GEO",
            (123.950, 10.350),
            (123.970, 10.350),
            with_memberships=False,
        )
        self.origin = Point(123.952, 10.350, srid=4326)
        self.destination.return_value = (Point(123.967, 10.350, srid=4326), 100)
        self.assertFalse(variant.route_transit_points.exists())

        with CaptureQueriesContext(connection) as queries:
            option = self._search(max_transfers=0).data["data"]["options"][0]
            detail = self._detail(option["selection"]).data["data"]

        self.assertFalse(any("ROUTE_TRANSIT_POINT" in query["sql"] for query in queries))
        self.assertEqual(option["route_sequence"], ["GEO"])
        self.assertEqual(option["route_alignment_status"], "unreviewed")
        self.assertFalse(option["passenger_ready"])
        self.assertGreater(detail["ride_legs"][0]["ride_distance_meters"], 25)
        self.assertLess(
            detail["ride_legs"][0]["boarding"]["route_position"]["fraction"],
            detail["ride_legs"][0]["alighting"]["route_position"]["fraction"],
        )

    def test_legacy_stop_edits_leave_geometry_and_existing_selection_eligible(self):
        option = self._search().data["data"]["options"][0]
        original = self._detail(option["selection"]).data["data"]["ride_legs"][1]
        variant = self.variants[1]
        RouteTransitPoint.objects.filter(JRV_ID=variant).delete()
        TransitPoint.objects.filter(pk=variant.JRV_DESTINATION_ID_id).update(
            TRPT_NAME="Updated terminal label",
            TRPT_POINT=Point(123.940, 10.340, srid=4326),
        )
        variant.save(update_fields=["JRV_UPDATED_AT"])

        response = self._detail(option["selection"])
        self.assertEqual(response.status_code, 200, response.data)
        ride = response.data["data"]["ride_legs"][1]
        self.assertEqual(ride["geometry_revision"], original["geometry_revision"])
        self.assertEqual(ride["geometry"], original["geometry"])
        self.assertEqual(ride["direction"]["toward"], "Updated terminal label")

    def test_self_intersecting_geometry_is_excluded_and_selection_is_stale(self):
        token = self._search().data["data"]["options"][0]["selection"]
        JeepneyRouteVariant.objects.filter(pk=self.variants[1].pk).update(
            JRV_GEOMETRY=LineString(
                (123.920, 10.310),
                (123.925, 10.330),
                (123.925, 10.310),
                (123.920, 10.330),
                srid=4326,
            ),
        )
        self.provider.reset_mock()
        result = self._search().data["data"]
        self.assertEqual(result["options"], [])
        self.assertEqual(result["coverage"]["variants_excluded_by_spatial_validation"], 1)
        self.assertEqual(self._detail(token).status_code, 409)
        self.provider.assert_not_called()

    def test_itineraries_are_available_without_an_active_serviceable_boundary(self):
        ServiceableBoundary.objects.update(SBND_IS_ACTIVE=False)
        response = self._search()

        self.assertEqual(response.status_code, 200, response.data)
        result = response.data["data"]
        self.assertTrue(result["options"])
        self.assertEqual(result["coverage"]["variants_excluded_by_spatial_validation"], 0)
        self.assertEqual(self._detail(result["options"][0]["selection"]).status_code, 200)

    def test_curved_ride_detail_preserves_vertices_between_ordered_positions(self):
        curve = (123.910, 10.312)
        JeepneyRouteVariant.objects.filter(pk=self.variants[0].pk).update(
            JRV_GEOMETRY=LineString((123.900, 10.310), curve, (123.920, 10.310), srid=4326),
        )
        self.destination.return_value = (Point(123.917, 10.310, srid=4326), 100)
        option = self._search(max_transfers=0).data["data"]["options"][0]
        ride = self._detail(option["selection"]).data["data"]["ride_legs"][0]

        self.assertEqual(len(ride["geometry"]), 3)
        self.assertEqual(ride["geometry"][1], {"longitude": curve[0], "latitude": curve[1]})
        for index, endpoint in ((0, "boarding"), (-1, "alighting")):
            point = ride[endpoint]["route_position"]
            self.assertEqual(
                ride["geometry"][index],
                {"longitude": point["longitude"], "latitude": point["latitude"]},
            )
        self.assertLess(ride["boarding"]["route_position"]["fraction"], ride["alighting"]["route_position"]["fraction"])

    def test_search_detail_distance_parity_batches_nonzero_access_and_transfer_gaps(self):
        self.origin = Point(123.901, 10.3105, srid=4326)
        JeepneyRouteVariant.objects.filter(pk=self.variants[1].pk).update(
            JRV_GEOMETRY=LineString((123.9203, 10.3104), (123.9203, 10.330), srid=4326),
        )
        JeepneyRouteVariant.objects.filter(pk=self.variants[2].pk).update(
            JRV_GEOMETRY=LineString((123.9207, 10.3304), (123.940, 10.3304), srid=4326),
        )
        for point, depth in (
            ((123.917, 10.311), 0),
            ((123.9208, 10.328), 1),
            ((123.938, 10.331), 2),
        ):
            with self.subTest(depth=depth):
                self.destination.return_value = (Point(*point, srid=4326), 100)
                search = self._search(max_transfers=depth).data["data"]
                option = search["options"][0]
                self.assertEqual(option["transfer_count"], depth)
                payload = signing.loads(option["selection"], salt=service.SELECTION_SALT)
                with CaptureQueriesContext(connection) as queries:
                    response = self._detail(option["selection"])
                self.assertEqual(response.status_code, 200, response.data)
                detail = response.data["data"]
                self.assertEqual(detail["rank"], option["rank"])
                self.assertEqual(
                    [leg["route_code"] for leg in detail["ride_legs"]],
                    option["route_sequence"],
                )
                self.assertAlmostEqual(
                    detail["totals"]["straight_line_walking_distance_meters"],
                    option["straight_line_walking_distance_meters"],
                    places=6,
                )
                self.assertAlmostEqual(
                    detail["totals"]["ranking_cost_meters"],
                    option["ranking_cost_meters"],
                    places=6,
                )
                self.assertEqual(
                    detail["totals"]["ride_distance_meters"],
                    option["ride_distance_meters"],
                )
                # The estimate is the ranking cost at walking speed, plus the first wait.
                self.assertEqual(
                    option["estimated_minutes"],
                    math.ceil(option["ranking_cost_meters"] / (75 / 1.3) + 5),
                )
                self.assertEqual(
                    detail["totals"]["estimated_minutes"],
                    option["estimated_minutes"],
                )
                self.assertAlmostEqual(
                    detail["totals"]["transfer_penalty_meters"],
                    depth * TRANSFER_PENALTY_METERS,
                )
                for signed, leg in zip(payload["legs"], detail["ride_legs"], strict=True):
                    self.assertEqual(leg["variant_id"], signed[0])
                    self.assertEqual(
                        leg["boarding"]["route_position"]["fraction"],
                        signed[1],
                    )
                    self.assertEqual(
                        leg["alighting"]["route_position"]["fraction"],
                        signed[2],
                    )
                    self.assertGreaterEqual(leg["ride_distance_meters"], 25)
                batches = [
                    query
                    for query in queries
                    if "AS points(start_wkt, end_wkt, position)" in query["sql"]
                ]
                self.assertEqual(len(batches), 1)
                walks = [
                    detail["access_walk"],
                    *[
                        transfer["walk"]
                        for transfer in detail["transfers"]
                    ],
                    detail["egress_walk"],
                ]
                spherical_cost = sum(
                    GoogleMapsService.calculate_distance_meters(
                        walk["from"]["latitude"],
                        walk["from"]["longitude"],
                        walk["to"]["latitude"],
                        walk["to"]["longitude"],
                    )
                    for walk in walks
                ) + option["ride_distance_meters"] * RIDE_COST_PER_METER + depth * TRANSFER_PENALTY_METERS
                self.assertNotAlmostEqual(
                    spherical_cost,
                    option["ranking_cost_meters"],
                    places=4,
                )
                print(
                    f"Distance parity depth={depth}: search={option['ranking_cost_meters']:.9f}, "
                    f"previous_spherical={spherical_cost:.9f}, detail={detail['totals']['ranking_cost_meters']:.9f}",
                )

    def test_candidate_budget_reports_incomplete_search_instead_of_no_routes(self):
        search = CoordinateJourneyService.search

        def limited_search(**kwargs):
            kwargs["limits"] = replace(kwargs["limits"], maximum_search_work=1)
            return search(**kwargs)

        with patch.object(CoordinateJourneyService, "search", side_effect=limited_search):
            result = self._search().data["data"]
        self.assertEqual(result["options"], [])
        self.assertEqual(result["reason"], "search_incomplete")
        self.assertEqual(result["coverage"]["incomplete_reason"], "candidate_budget")
        self.assertTrue(result["coverage"]["alternatives_unchecked"])
        self.provider.assert_not_called()

    def test_connection_budget_keeps_completed_direct_candidates(self):
        self.destination.return_value = (Point(123.917, 10.310, srid=4326), 100)
        with patch.object(RouteConnectionService, "discover", side_effect=RouteConnectionBudgetExceeded):
            result = self._search().data["data"]
        self.assertEqual(result["options"][0]["route_sequence"], ["A"])
        self.assertIsNone(result["reason"])
        self.assertEqual(result["coverage"]["incomplete_reason"], "connection_budget")

    def test_sql_timeout_keeps_direct_selection_and_existing_incomplete_contract(self):
        self.destination.return_value = (Point(123.917, 10.310, srid=4326), 100)

        def cancel_discovery(**kwargs):
            with connection.cursor() as cursor:
                cursor.execute("SET LOCAL statement_timeout = '1ms'")
                cursor.execute("SELECT pg_sleep(0.05)")

        with patch.object(RouteConnectionService, "discover", side_effect=cancel_discovery):
            response = self._search()
        self.assertEqual(response.status_code, 200)
        result = response.data["data"]
        self.assertEqual(result["options"][0]["route_sequence"], ["A"])
        self.assertIsNone(result["reason"])
        self.assertEqual(result["coverage"]["incomplete_reason"], "connection_budget")
        self.assertTrue(result["coverage"]["alternatives_unchecked"])
        detail = self.client.post(
            self.base + "detail/",
            {"selection": result["options"][0]["selection"]},
            format="json",
        )
        self.assertEqual(detail.status_code, 200)
        self.assertEqual(detail.data["data"]["transfer_count"], 0)
        self.provider.assert_not_called()

    def test_sql_timeout_without_direct_candidates_reports_incomplete_search(self):
        def cancel_discovery(**kwargs):
            with connection.cursor() as cursor:
                cursor.execute("SET LOCAL statement_timeout = '1ms'")
                cursor.execute("SELECT pg_sleep(0.05)")

        with patch.object(RouteConnectionService, "discover", side_effect=cancel_discovery):
            response = self._search()
        self.assertEqual(response.status_code, 200)
        result = response.data["data"]
        self.assertEqual(result["options"], [])
        self.assertEqual(result["reason"], "search_incomplete")
        self.assertEqual(result["coverage"]["incomplete_reason"], "connection_budget")
        self.assertTrue(result["coverage"]["alternatives_unchecked"])
        self.provider.assert_not_called()

    def test_ride_measurement_timeout_reports_incomplete_candidate_evaluation(self):
        self.destination.return_value = (Point(123.917, 10.310, srid=4326), 100)

        def cancel_measurement(**kwargs):
            with connection.cursor() as cursor:
                cursor.execute("SET LOCAL statement_timeout = '1ms'")
                cursor.execute("SELECT pg_sleep(0.05)")

        with patch(
            "apps.transit.services.coordinate_journey_service.measure_journey_rides",
            side_effect=cancel_measurement,
        ):
            response = self._search()

        self.assertEqual(response.status_code, 200)
        result = response.data["data"]
        self.assertEqual(result["options"], [])
        self.assertEqual(result["reason"], "search_incomplete")
        self.assertEqual(result["coverage"]["incomplete_reason"], "candidate_budget")
        self.assertTrue(result["coverage"]["alternatives_unchecked"])
        self.provider.assert_not_called()

    def test_terminal_mismatch_allows_forward_return_as_geometry_preview(self):
        reverse = self._variant("REV", (123.920, 10.310), (123.900, 10.310))
        TransitPoint.objects.filter(pk=reverse.JRV_DESTINATION_ID_id).update(
            TRPT_POINT=Point(123.896, 10.316, srid=4326),
        )
        self.origin = Point(123.917, 10.310, srid=4326)
        self.destination.return_value = (Point(123.901, 10.310, srid=4326), 100)

        for cap in range(3):
            with self.subTest(cap=cap):
                response = self._search(max_transfers=cap)
                self.assertEqual(response.status_code, 200, response.data)
                result = response.data["data"]
                option = result["options"][0]
                self.assertEqual(option["route_sequence"], ["REV"])
                self.assertEqual(option["route_alignment_status"], "unreviewed")
                self.assertFalse(option["passenger_ready"])
                self.assertIsNone(result["reason"])
                self.assertEqual(result["coverage"]["variants_excluded_by_spatial_validation"], 0)
                self.assertIsNone(result["coverage"]["incomplete_reason"])

    def test_empty_reason_distinguishes_endpoints_direction_and_minimum_ride(self):
        for origin, destination, reason, validation_stage in (
            ((123.970, 10.350), (123.917, 10.310), "no_route_near_origin", None),
            ((123.901, 10.310), (123.970, 10.350), "no_route_near_destination", None),
            ((123.917, 10.310), (123.901, 10.310), "no_forward_journey", None),
            ((123.901, 10.310), (123.90105, 10.310), "candidate_excluded_by_validation", "minimum_ride_distance"),
        ):
            with self.subTest(reason=reason, validation_stage=validation_stage):
                self.destination.return_value = (Point(*destination, srid=4326), 100)
                result = self._search(
                    latitude=origin[1],
                    longitude=origin[0],
                    max_transfers=0,
                ).data["data"]
                self.assertEqual(result["reason"], reason)
                self.assertEqual(result["validation_stage"], validation_stage)
        self.provider.assert_not_called()

    def test_direct_options_survive_cheaper_transfers_and_partial_expansion(self):
        self.origin = Point(123.951, 10.350, srid=4326)
        self.destination.return_value = (Point(123.969, 10.350, srid=4326), 100)
        self._variant("DIR", (123.950, 10.354), (123.970, 10.354))
        self._variant("X", (123.950, 10.350), (123.960, 10.350))
        self._variant("Y", (123.960, 10.350), (123.970, 10.350))
        search = CoordinateJourneyService.search

        def limited_search(**kwargs):
            kwargs["limits"] = replace(kwargs["limits"], maximum_journeys=1)
            return search(**kwargs)

        with (
            patch.object(CoordinateJourneyService, "search", side_effect=limited_search),
            patch.object(service, "EVALUATION_LIMITS", replace(service.EVALUATION_LIMITS, maximum_candidates=1)),
        ):
            for cap in range(3):
                with self.subTest(cap=cap):
                    result = self._search(max_transfers=cap).data["data"]
                    routes = [option["route_sequence"] for option in result["options"]]
                    self.assertIn(["DIR"], routes)
                    if cap:
                        self.assertIn(["X", "Y"], routes)
                    self.assertLessEqual(self.provider.call_count, service.EVALUATION_LIMITS.maximum_walking_requests)
                    self.provider.reset_mock()

        def partial_search(**kwargs):
            kwargs["limits"] = replace(kwargs["limits"], maximum_search_work=1)
            return search(**kwargs)

        with patch.object(CoordinateJourneyService, "search", side_effect=partial_search):
            result = self._search(max_transfers=2).data["data"]
        self.assertEqual(result["coverage"]["incomplete_reason"], "candidate_budget")
        self.assertEqual([option["route_sequence"] for option in result["options"]], [["DIR"]])

    def test_provider_failure_is_distinct_from_empty_and_provisional_results(self):
        empty = self._search(max_transfers=0).data["data"]
        self.assertEqual(empty["reason"], "no_forward_journey")
        self.assertEqual(empty["options"], [])
        self.provider.assert_not_called()
        self.provider.side_effect = None
        self.provider.return_value = GoogleWalkingResult(
            GoogleWalkingStatus.TIMEOUT,
            diagnostic_code="request_timeout",
        )
        response = self._search()
        self.assertEqual(response.status_code, 200, response.data)
        search = response.data["data"]
        self.assertIsNone(search["reason"])
        self.assertFalse(search["coverage"]["walking_provider_unavailable"])
        candidate = search["options"][0]
        detail = self._detail(candidate["selection"]).data["data"]
        self.assertFalse(candidate["passenger_ready"])
        self.assertFalse(candidate["has_blocking_evidence"])
        self.assertEqual(detail["transfers"][0]["validation_status"], "provisional")
        self.assertEqual(detail["access_walk"]["status"], "not_evaluated")
        self.assertIsNone(detail["access_walk"]["diagnostic_code"])
        self.provider.assert_not_called()
        self.assertIsNone(detail["access_walk"]["mapped_distance_meters"])

    def test_geometry_ranking_is_deterministic_and_independent_of_google_walking(self):
        for index in range(4):
            latitude = 10.310 + 0.0003 * (index + 1)
            self._variant(f"ALT{index}", (123.900, latitude), (123.920, latitude))
        self.destination.return_value = (Point(123.917, 10.310, srid=4326), 100)
        self.provider.side_effect = AssertionError("Geometric guidance must not request walking routes.")
        first = self._search(max_transfers=0).data["data"]
        second = self._search(max_transfers=0).data["data"]
        self.assertEqual(first["options"][0]["route_sequence"], ["A"])
        self.assertEqual(
            [option["route_sequence"] for option in first["options"]],
            [option["route_sequence"] for option in second["options"]],
        )
        self.assertEqual(
            len({tuple(option["route_sequence"]) for option in first["options"]}),
            len(first["options"]),
        )
        self.assertTrue(first["coverage"]["alternatives_unchecked"])
        self.provider.assert_not_called()
        self.places.assert_not_called()

    def test_each_route_sequence_appears_once_across_transfer_areas(self):
        # B meets A at two separate places, so one sequence has two transfer areas.
        JeepneyRouteVariant.objects.filter(pk=self.variants[1].pk).update(
            JRV_GEOMETRY=LineString(
                (123.910, 10.310), (123.910, 10.313), (123.920, 10.313), (123.920, 10.330), srid=4326,
            ),
        )
        self._variant("E", (123.920, 10.310), (123.920, 10.313))
        self.destination.return_value = (Point(123.920, 10.328, srid=4326), 100)
        options = self._search().data["data"]["options"]
        sequences = [tuple(option["route_sequence"]) for option in options]
        self.assertIn(("A", "B"), sequences)
        self.assertEqual(len(set(sequences)), len(sequences))
        self.provider.assert_not_called()

    def test_routes_sharing_stops_merge_and_reach_detail(self):
        self._variant("A2", (123.900, 10.3101), (123.920, 10.3101))
        self._variant("FAR", (123.900, 10.312), (123.920, 10.312))
        self.destination.return_value = (Point(123.917, 10.310, srid=4326), 100)
        options = self._search(max_transfers=0).data["data"]["options"]
        self.assertEqual(
            [(option["route_sequence"], option["alternative_routes"]) for option in options],
            [(["A"], [["A2"]]), (["FAR"], [[]])],
        )
        selection = options[0]["selection"]
        (ride,) = self._detail(selection).data["data"]["ride_legs"]
        self.assertEqual(ride["route_code"], "A")
        self.assertEqual(ride["alternative_route_codes"], ["A2"])
        self.assertEqual(ride["other_street_route_codes"], [])

        # An alternative that changes can no longer be promised to the passenger.
        JeepneyRouteVariant.objects.filter(JRT_ID__JRT_CODE="A2").update(
            JRV_GEOMETRY=LineString((123.900, 10.320), (123.920, 10.320), srid=4326),
        )
        self.assertEqual(self._detail(selection).status_code, 409)

    def test_an_alternative_on_other_streets_is_named(self):
        self._variant("A2", (123.900, 10.310), (123.920, 10.310))
        JeepneyRouteVariant.objects.filter(JRT_ID__JRT_CODE="A2").update(
            JRV_GEOMETRY=LineString(
                (123.900, 10.310), (123.907, 10.310), (123.907, 10.3107), (123.912, 10.3107),
                (123.912, 10.310), (123.920, 10.310), srid=4326,
            ),
        )
        self.destination.return_value = (Point(123.917, 10.310, srid=4326), 100)
        options = self._search(max_transfers=0).data["data"]["options"]
        (ride,) = self._detail(options[0]["selection"]).data["data"]["ride_legs"]
        self.assertEqual(ride["alternative_route_codes"], ["A2"])
        self.assertEqual(ride["other_street_route_codes"], ["A2"])

    def test_transfer_alternatives_stay_with_their_own_ride(self):
        self._variant("B2", (123.920, 10.310), (123.920, 10.330))
        self.destination.return_value = (Point(123.920, 10.328, srid=4326), 100)
        options = self._search(max_transfers=1).data["data"]["options"]
        self.assertEqual(options[0]["route_sequence"], ["A", "B"])
        self.assertEqual(options[0]["alternative_routes"], [[], ["B2"]])
        detail = self._detail(options[0]["selection"]).data["data"]
        self.assertEqual(
            [ride["alternative_route_codes"] for ride in detail["ride_legs"]],
            [[], ["B2"]],
        )

    def test_rides_list_places_to_look_for(self):
        def building(longitude, latitude, name):
            return longitude - 0.0001, latitude + 0.0001, longitude + 0.0001, latitude + 0.0003, name, 1
        use_places(
            self,
            landmarks=[(123.920, 10.3101, "Transfer Mall")],
            ride_landmarks=[
                building(123.907, 10.310, "Early Mall"),
                building(123.915, 10.310, "Ready Mall"),
                # This name already describes the transfer spot.
                building(123.916, 10.310, "Transfer Mall"),
                # A trip names each place once.
                building(123.920, 10.325, "Early Mall"),
            ],
        )
        option = self._search().data["data"]["options"][0]
        first, second, _ = self._detail(option["selection"]).data["data"]["ride_legs"]
        self.assertEqual([item["name"] for item in first["passing_landmarks"]], ["Early Mall"])
        ready = first["get_ready_landmark"]
        self.assertEqual(ready["name"], "Ready Mall")
        self.assertAlmostEqual(ready["location"]["longitude"], 123.915, places=6)
        self.assertAlmostEqual(ready["location"]["latitude"], 10.3102, places=6)
        self.assertAlmostEqual(ready["meters_before_stop"], 547, delta=12)
        self.assertEqual(second["passing_landmarks"], [])
        self.assertIsNone(second["get_ready_landmark"])
        self.assertEqual(first["heading_landmark"], "Transfer Mall")
        self.assertIsNone(second["heading_landmark"])

    def test_routes_that_separate_after_the_stop_are_named_by_it(self):
        other = self._variant("A2", (123.900, 10.310), (123.920, 10.310))
        JeepneyRouteVariant.objects.filter(pk=other.pk).update(
            JRV_GEOMETRY=LineString((123.900, 10.310), (123.920, 10.310), (123.920, 10.290), srid=4326),
        )
        self.destination.return_value = (Point(123.917, 10.310, srid=4326), 100)
        use_places(
            self, landmarks=[(123.917, 10.3101, "Stop Chapel"), (123.921, 10.310, "End Chapel")],
        )
        option = self._search(max_transfers=0).data["data"]["options"][0]
        self.assertEqual(option["alternative_routes"], [["A2"]])
        (ride,) = self._detail(option["selection"]).data["data"]["ride_legs"]
        self.assertEqual(ride["heading_landmark"], "Stop Chapel")
        # The direction uses the name of the area, and the stop keeps the name of the building.
        use_places(
            self, landmarks=[(123.917, 10.3101, "JY Supermarket"), (123.921, 10.310, "End Chapel")],
        )
        (ride,) = self._detail(option["selection"]).data["data"]["ride_legs"]
        self.assertEqual(ride["heading_landmark"], "JY Square")
        self.assertEqual(ride["alighting"]["spot_name"]["landmark"], "JY Supermarket")

    def test_a_disputed_route_is_not_merged_with_an_unreviewed_one(self):
        other = self._variant("A2", (123.900, 10.310), (123.920, 10.310))
        other.refresh_from_db()
        self.destination.return_value = (Point(123.917, 10.310, srid=4326), 100)
        evidence = json.dumps([{
            "variant_id": other.pk,
            "geometry_revision": service._variants([other.pk])[other.pk].revision,
            "alignment_status": "disputed",
        }])
        with override_settings(EXPERIMENTAL_ITINERARY_ROUTE_EVIDENCE=evidence):
            options = self._search(max_transfers=0).data["data"]["options"]
        self.assertEqual(
            sorted(option["route_sequence"] for option in options),
            [["A"], ["A2"]],
        )
        self.assertTrue(all(option["alternative_routes"] == [[]] for option in options))

    def test_selection_signed_before_alternatives_still_opens(self):
        self.destination.return_value = (Point(123.917, 10.310, srid=4326), 100)
        option = self._search(max_transfers=0).data["data"]["options"][0]
        payload = signing.loads(option["selection"], salt=service.SELECTION_SALT)
        del payload["alternatives"]
        response = self._detail(signing.dumps(payload, salt=service.SELECTION_SALT, compress=True))
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["data"]["ride_legs"][0]["alternative_route_codes"], [])

    def test_walking_is_offered_only_for_trips_short_enough_to_walk(self):
        # The A route runs beside each trip, so its rides need little walking.
        for longitude, offered, recommended in (
            (123.903, True, True),
            (123.910, True, False),
            (123.917, False, None),
        ):
            with self.subTest(longitude=longitude):
                self.destination.return_value = (Point(longitude, 10.310, srid=4326), 100)
                result = self._search(max_transfers=0).data["data"]
                self.assertEqual(result["options"][0]["route_sequence"], ["A"])
                self.assertEqual(result["walking"] is not None, offered)
                if offered:
                    self.assertIs(result["walking"]["recommended"], recommended)
                    self.assertGreaterEqual(result["walking"]["estimated_minutes"], 1)

    def test_rides_needing_as_much_walking_as_a_short_trip_are_hidden(self):
        self.origin = Point(123.901, 10.3115, srid=4326)
        self.destination.return_value = (Point(123.902, 10.3115, srid=4326), 100)
        result = self._search(max_transfers=0).data["data"]
        self.assertEqual(result["options"], [])
        self.assertEqual(result["reason"], "walking_is_shorter")
        self.assertTrue(result["walking"]["recommended"])
        self.assertEqual(result["walking"]["estimated_minutes"], 2)

    def test_transfers_to_a_ride_short_enough_to_walk_are_hidden(self):
        # The A route ends 111 or 443 meters before the destination, which is beside the B route.
        for latitude, expected in (
            (10.311, [["A"]]),
            (10.314, [["A"], ["A", "B"]]),
        ):
            with self.subTest(latitude=latitude):
                self.destination.return_value = (Point(123.920, latitude, srid=4326), 100)
                options = self._search(max_transfers=1).data["data"]["options"]
                self.assertEqual([option["route_sequence"] for option in options], expected)

    def test_a_short_ride_stays_when_no_other_trip_reaches_the_destination(self):
        # Only the B route passes within 500 meters, 221 meters after the transfer.
        self.destination.return_value = (Point(123.9245, 10.312, srid=4326), 100)
        (option,) = self._search(max_transfers=1).data["data"]["options"]
        self.assertEqual(option["route_sequence"], ["A", "B"])
        rides = self._detail(option["selection"]).data["data"]["ride_legs"]
        self.assertLess(rides[1]["ride_distance_meters"], service.WORTHWHILE_RIDE_METERS)

    def test_less_walking_ranks_above_a_slightly_faster_trip(self):
        # NEAR stops beside both places but goes around a block. FAR is a minute faster with a longer walk.
        JeepneyRouteVariant.objects.filter(pk=self.variants[0].pk).delete()
        near = self._variant("NEAR", (123.900, 10.310), (123.920, 10.310))
        near.JRV_GEOMETRY = LineString(
            (123.900, 10.310), (123.905, 10.310), (123.905, 10.3135), (123.910, 10.3135),
            (123.910, 10.310), (123.920, 10.310), srid=4326,
        )
        near.save()
        self._variant("FAR", (123.900, 10.30873), (123.920, 10.30873))
        self.origin = Point(123.902, 10.310, srid=4326)
        self.destination.return_value = (Point(123.918, 10.3095, srid=4326), 100)
        first, second = self._search(max_transfers=0).data["data"]["options"]
        self.assertEqual([first["route_sequence"], second["route_sequence"]], [["NEAR"], ["FAR"]])
        self.assertEqual([first["rank"], second["rank"]], [1, 2])
        # The shown times stay the real estimates.
        self.assertGreater(first["ranking_cost_meters"], second["ranking_cost_meters"])
        self.assertLess(first["ranking_cost_meters"] - second["ranking_cost_meters"], 150)

    def _trips_past_the_destination(self, *, latitude):
        """Search where A passes the destination and then meets BACK, which returns to it."""
        self.origin = Point(123.902, 10.310, srid=4326)
        self.destination.return_value = (Point(123.915, latitude, srid=4326), 100)
        back = self._variant("BACK", (123.920, 10.310), (123.908, 10.3125))
        back.JRV_GEOMETRY = LineString(
            (123.920, 10.310), (123.920, 10.3125), (123.908, 10.3125), srid=4326,
        )
        back.save()
        return [
            option["route_sequence"]
            for option in self._search(max_transfers=1).data["data"]["options"]
        ]

    def test_leaving_a_jeepney_that_already_goes_there_is_hidden(self):
        with patch.object(
            service,
            "_without_needless_transfers",
            side_effect=lambda transfers, *_, **__: transfers,
        ):
            self.assertEqual(
                self._trips_past_the_destination(latitude=10.3105), [["A"], ["A", "BACK"]],
            )
        self.assertEqual(
            [option["route_sequence"] for option in self._search(max_transfers=1).data["data"]["options"]],
            [["A"]],
        )

    def test_a_transfer_that_saves_walking_stays(self):
        # BACK stops closer to the destination than A does.
        self.assertIn(["A", "BACK"], self._trips_past_the_destination(latitude=10.312))

    def test_a_transfer_stays_when_another_route_can_start_it(self):
        self._variant("A2", (123.900, 10.310), (123.920, 10.310))
        self.assertIn(["A", "BACK"], self._trips_past_the_destination(latitude=10.3105))

    def test_a_ride_shortened_by_moving_its_spot_is_checked_again(self):
        self.destination.return_value = (Point(123.920, 10.314, srid=4326), 100)
        # The final spot moves about 70 meters back, which leaves a ride of about 372 meters.
        use_places(self, corners=[(123.920, 10.31336, "Fixture St. corner Sample St.")])
        options = self._search(max_transfers=1).data["data"]["options"]
        self.assertEqual([option["route_sequence"] for option in options], [["A"]])

    def test_spots_move_to_corners_and_details_name_them(self):
        self.origin = Point(123.9012, 10.3105, srid=4326)
        self.destination.return_value = (Point(123.920, 10.328, srid=4326), 100)
        before = self._search().data["data"]["options"][0]
        use_places(
            self,
            corners=[
                (123.9015, 10.3101, "First St. corner Main St."),
                (123.920, 10.3101, "Main St. corner North Rd."),
                (123.9201, 10.3278, "Last St. corner North Rd."),
            ],
            landmarks=[(123.9016, 10.3102, "Town Market")],
        )
        option = self._search().data["data"]["options"][0]
        detail = self._detail(option["selection"]).data["data"]
        first, second = detail["ride_legs"]
        self.assertEqual(
            first["boarding"]["spot_name"],
            {
                "corner": "First St. corner Main St.",
                "landmark": "Town Market",
                "landmark_location": {"latitude": 10.3102, "longitude": 123.9016},
            },
        )
        self.assertAlmostEqual(first["boarding"]["route_position"]["longitude"], 123.9015, places=5)
        for access in (first["alighting"], second["boarding"]):
            self.assertEqual(
                access["spot_name"],
                {"corner": "Main St. corner North Rd.", "landmark": None, "landmark_location": None},
            )
        self.assertAlmostEqual(second["alighting"]["route_position"]["latitude"], 10.3278, places=5)
        # The list and the details describe the same moved spots.
        self.assertNotAlmostEqual(option["ride_distance_meters"], before["ride_distance_meters"], places=0)
        for field in ("ride_distance_meters", "straight_line_walking_distance_meters", "ranking_cost_meters"):
            self.assertAlmostEqual(detail["totals"][field], option[field], places=6)
        # Named spots make the Google lookup unnecessary.
        self.places.assert_not_called()

    def test_only_unnamed_spots_ask_google_for_a_landmark(self):
        self.destination.return_value = (Point(123.917, 10.310, srid=4326), 100)
        use_places(self, corners=[(self.origin.x, self.origin.y, "First St. corner Main St.")])
        option = self._search(max_transfers=0).data["data"]["options"][0]
        (ride,) = self._detail(option["selection"]).data["data"]["ride_legs"]
        self.assertIsNone(ride["boarding"]["landmark"])
        self.assertIsNone(ride["alighting"]["spot_name"])
        self.assertEqual(ride["alighting"]["landmark"]["name"], "Synthetic landmark")
        self.assertEqual(self.places.call_count, 1)

    def test_merchant_arrival_landmark_sets_the_drop_off(self):
        self.destination.return_value = (Point(123.917, 10.3105, srid=4326), 100)
        use_places(self, corners=[(123.917, 10.310, "Main St. corner Side St.")])
        arrival = SimpleNamespace(
            BLMK_ID=7,
            BLMK_NAME="Blue gate",
            BLMK_POINT=Point(123.9174, 10.3102, srid=4326),
            BLMK_ACCESS_DIRECTIONS="Enter beside the bakery.",
        )
        with patch.object(service.DirectJourneyService, "_get_arrival_landmark", return_value=arrival):
            option = self._search(max_transfers=0).data["data"]["options"][0]
            detail = self._detail(option["selection"]).data["data"]
        alighting = detail["ride_legs"][0]["alighting"]
        self.assertAlmostEqual(alighting["route_position"]["longitude"], 123.9174, places=5)
        self.assertEqual(alighting["spot_name"]["landmark"], "Blue gate")
        self.assertEqual(
            alighting["spot_name"]["landmark_location"],
            {"latitude": 10.3102, "longitude": 123.9174},
        )
        self.assertEqual(detail["arrival_landmark"]["access_directions"], "Enter beside the bakery.")

    def test_places_absence_or_failure_preserves_geometry_and_coordinates(self):
        option = self._search().data["data"]["options"][0]
        for unavailable in (None, requests.Timeout("fixture timeout")):
            self.places.reset_mock()
            self.places.side_effect = unavailable
            self.places.return_value = None
            response = self._detail(option["selection"])
            self.assertEqual(response.status_code, 200, response.data)
            detail = response.data["data"]
            self.assertFalse(detail["passenger_ready"])
            for ride in detail["ride_legs"]:
                self.assertIsNone(ride["boarding"]["landmark"])
                self.assertIsNone(ride["alighting"]["landmark"])
                self.assertEqual(
                    ride["geometry"][0]["latitude"],
                    ride["boarding"]["route_position"]["latitude"],
                )
                self.assertEqual(
                    ride["geometry"][-1]["longitude"],
                    ride["alighting"]["route_position"]["longitude"],
                )
            self.assertLessEqual(self.places.call_count, 6)
        self.provider.assert_not_called()

    def test_passenger_ready_requires_independent_evidence_and_changes_invalidate_selection(self):
        sample = self._search().data["data"]["options"][0]
        payload = signing.loads(sample["selection"], salt=service.SELECTION_SALT)
        evidence = []
        revisions = dict(payload["variants"])
        variants = {variant.pk: variant for variant in self.variants}
        for variant_id, boarding, alighting in payload["legs"]:
            for fraction, use in ((boarding, AccessUse.BOARDING), (alighting, AccessUse.ALIGHTING)):
                position = variants[variant_id].JRV_GEOMETRY.interpolate_normalized(fraction)
                evidence.append({
                    "variant_id": variant_id,
                    "geometry_revision": revisions[variant_id],
                    "fraction": fraction,
                    "use": use,
                    "latitude": position.y + 0.00002,
                    "longitude": position.x,
                    "coordinate_verified": True,
                    "permission": "permitted",
                })
        with override_settings(EXPERIMENTAL_ITINERARY_ACCESS_EVIDENCE=json.dumps(evidence)):
            self.assertEqual(self._detail(sample["selection"]).status_code, 409)
            option = self._search().data["data"]["options"][0]
            detail = self._detail(option["selection"]).data["data"]
            self.assertFalse(option["passenger_access_verified"])
            self.assertFalse(detail["transfers"][0]["passenger_access_verified"])
            self.assertFalse(option["passenger_ready"])
            self.assertFalse(detail["passenger_ready"])
            self.assertFalse(detail["transfers"][0]["passenger_ready"])
            reviews = [
                {
                    "variant_id": variant_id,
                    "geometry_revision": revision,
                    "alignment_status": "reviewed",
                    "provenance": "Synthetic field review",
                }
                for variant_id, revision in revisions.items()
            ]
            with override_settings(EXPERIMENTAL_ITINERARY_ROUTE_EVIDENCE=json.dumps(reviews)):
                self.assertEqual(self._detail(option["selection"]).status_code, 409)
                reviewed = self._search().data["data"]["options"][0]
                detail = self._detail(reviewed["selection"]).data["data"]
                self.assertFalse(reviewed["passenger_ready"])
                self.assertEqual(reviewed["route_alignment_status"], "reviewed")
                self.assertFalse(detail["passenger_ready"])
                self.assertFalse(detail["transfers"][0]["passenger_ready"])
                self.assertEqual(detail["ride_legs"][0]["route_provenance"], "Synthetic field review")
            self.assertEqual(self._detail(reviewed["selection"]).status_code, 409)
