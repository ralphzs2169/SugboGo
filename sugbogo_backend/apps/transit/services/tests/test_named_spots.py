"""Check place data, corner generation and spot moves without a database."""

import json
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.gis.geos import LineString, Point
from django.test import SimpleTestCase

from apps.transit.services import named_spot_service, place_name_service
from apps.transit.services.coordinate_route_matching_service import RoutePosition
from apps.transit.services.named_spot_service import named_ride_keys
from apps.transit.services.pedestrian_access_service import AccessUse, access_location_key
from apps.transit.services.place_name_generation_service import (
    build_corners,
    build_landmarks,
    build_ride_landmarks,
)
from apps.transit.services.place_name_service import Place, PlaceIndex, describe_spot


def _way(name, nodes, *, highway="residential"):
    """Build a street from node IDs and coordinates."""
    return {
        "tags": {"name": name, "highway": highway},
        "nodes": [node for node, _, _ in nodes],
        "geometry": [{"lon": longitude, "lat": latitude} for _, longitude, latitude in nodes],
    }


class CornerGenerationTests(SimpleTestCase):
    def test_streets_that_cross_make_one_corner_named_by_importance(self):
        corners = build_corners([
            _way("Side Street", [(1, 123.900, 10.300), (2, 123.901, 10.300), (3, 123.902, 10.300)]),
            _way(
                "Main Boulevard",
                [(4, 123.901, 10.299), (2, 123.901, 10.300), (5, 123.901, 10.301)],
                highway="primary",
            ),
        ])
        self.assertEqual(corners, [[123.901, 10.3, "Main Blvd. corner Side St."]])

    def test_divided_roads_make_one_corner(self):
        corners = build_corners([
            _way("Side Street", [
                (1, 123.900, 10.300), (2, 123.901, 10.300), (3, 123.9012, 10.300), (6, 123.902, 10.300),
            ]),
            _way("Main Road", [(4, 123.901, 10.299), (2, 123.901, 10.300), (5, 123.901, 10.301)]),
            _way("Main Road", [(7, 123.9012, 10.299), (3, 123.9012, 10.300), (8, 123.9012, 10.301)]),
        ])
        self.assertEqual(corners, [[123.9011, 10.3, "Main Rd. corner Side St."]])

    def test_name_changes_and_extensions_are_not_corners(self):
        self.assertEqual(build_corners([
            _way("Old Street", [(1, 123.900, 10.300), (2, 123.901, 10.300)]),
            _way("New Street", [(2, 123.901, 10.300), (3, 123.902, 10.300)]),
            _way("Colon Street", [(4, 123.910, 10.300), (5, 123.911, 10.300), (6, 123.912, 10.300)]),
            _way("Colon Extension", [(5, 123.911, 10.300), (7, 123.911, 10.301)]),
        ]), [])

    def test_landmarks_use_area_centers_and_drop_duplicates(self):
        mall = {
            "tags": {"name": "Metro  Mall"},
            "bounds": {"minlon": 123.8, "minlat": 10.2, "maxlon": 124.0, "maxlat": 10.4},
        }
        closed = {"tags": {"name": "Formerly Plaza Fair"}, "lon": 123.9, "lat": 10.3}
        self.assertEqual(build_landmarks([mall, mall, closed]), [[123.9, 10.3, "Metro Mall"]])

    def test_ride_landmarks_keep_only_buildings_that_match_their_type(self):
        def building(name, **tags):
            return {
                "tags": {"name": name, **tags},
                "bounds": {"minlon": 123.8, "minlat": 10.2, "maxlon": 124.0, "maxlat": 10.4},
            }
        self.assertEqual(
            build_ride_landmarks([
                building("Metro Mall", shop="mall"),
                building("Town School", amenity="school"),
                building("Carbon Unit 3 Public Market", amenity="marketplace"),
                # Each of these would confuse a passenger.
                building("Grand Lobby", amenity="hospital"),
                building("Closed Mall", shop="mall"),
                building("Grocery Store", shop="supermarket"),
                building("A Very Long Name That Does Not Fit Beside a Pin", shop="mall"),
                {"tags": {"name": "Point Mall", "shop": "mall"}, "lon": 123.9, "lat": 10.3},
            ]),
            [
                [123.8, 10.2, 124.0, 10.4, "Carbon Market", 1],
                [123.8, 10.2, 124.0, 10.4, "Metro Mall", 1],
                [123.8, 10.2, 124.0, 10.4, "Town School", 3],
            ],
        )


class PlaceNameTests(SimpleTestCase):
    def test_bundled_file_is_complete_and_inside_its_bounds(self):
        data = json.loads(place_name_service.PLACE_NAMES_PATH.read_text(encoding="utf-8"))
        south, west, north, east = data["bounds"]
        self.assertIn("OpenStreetMap", data["attribution"])
        self.assertGreater(len(data["corners"]), 1000)
        self.assertGreater(len(data["landmarks"]), 200)
        for longitude, latitude, name in data["corners"] + data["landmarks"]:
            self.assertTrue(name.strip())
            # Large places can have a center slightly outside the downloaded area.
            self.assertTrue(west - 0.05 <= longitude <= east + 0.05, name)
            self.assertTrue(south - 0.05 <= latitude <= north + 0.05, name)
        corners, landmarks = place_name_service.place_indexes()
        longitude, latitude, name = data["corners"][len(data["corners"]) // 2]
        self.assertIn(name, [place.name for place in corners.near(longitude, latitude, 1)])

    def test_index_finds_places_across_cell_edges_nearest_first(self):
        index = PlaceIndex([
            Place(123.90001, 10.3, "east"), Place(123.89985, 10.3, "west"), Place(123.910, 10.3, "far"),
        ])
        self.assertEqual(
            [place.name for place in index.near(123.9, 10.3, 50)],
            ["east", "west"],
        )

    def test_unnamed_spot_has_no_description(self):
        with patch.object(place_name_service, "place_indexes", return_value=(PlaceIndex(), PlaceIndex())):
            self.assertIsNone(describe_spot(Point(123.9, 10.3, srid=4326)))

    def test_a_corner_allows_a_farther_landmark(self):
        # The landmark is about 111 meters away.
        landmarks = PlaceIndex([Place(123.9, 10.301, "Town Market")])
        corners = PlaceIndex([Place(123.9, 10.3, "First St. corner Main St.")])
        spot = Point(123.9, 10.3, srid=4326)
        with patch.object(place_name_service, "place_indexes", return_value=(corners, landmarks)):
            self.assertEqual(describe_spot(spot).landmark, "Town Market")
        with patch.object(place_name_service, "place_indexes", return_value=(PlaceIndex(), landmarks)):
            self.assertIsNone(describe_spot(spot))


class NamedRideKeyTests(SimpleTestCase):
    """Use an east-west route where 0.0001 degrees is about 11 meters."""

    def setUp(self):
        self.line = LineString((123.900, 10.300), (123.905, 10.300), (123.910, 10.300), srid=4326)

    def _leg(self, variant_id, line, boarding, alighting):
        def position(fraction):
            point = line.interpolate_normalized(fraction)
            return RoutePosition(Point(point.x, point.y, srid=4326), fraction)
        return SimpleNamespace(
            variant_id=variant_id,
            boarding_position=position(boarding),
            alighting_position=position(alighting),
            ride_distance_meters=line.length * (alighting - boarding) * 110_000,
        )

    def _keys(self, legs, lines, corners, *, evidence=None, alternatives=None, **options):
        indexes = (PlaceIndex(Place(*row, "corner") for row in corners), PlaceIndex())
        with patch.object(named_spot_service, "place_indexes", return_value=indexes):
            return named_ride_keys(
                SimpleNamespace(ride_legs=tuple(legs)),
                geometries=lines,
                alternatives=alternatives or [() for _ in legs],
                evidence=evidence or {},
                origin=options.pop("origin", legs[0].boarding_position.point),
                destination=legs[-1].alighting_position.point,
                maximum_access_meters=options.pop("maximum_access_meters", 500),
                maximum_egress_meters=500,
                **options,
            )

    def test_spots_move_both_ways_but_not_beyond_the_limit(self):
        leg = self._leg(1, self.line, 0.2, 0.8)
        # The first corner is behind the spot. The second is about 110 meters ahead of the drop-off.
        ((variant, boarding, alighting),) = self._keys(
            [leg], {1: self.line}, [(123.9016, 10.3001), (123.909, 10.300)],
        )
        self.assertEqual(variant, 1)
        self.assertAlmostEqual(boarding, 0.16, places=6)
        self.assertEqual(alighting, 0.8)

    def test_a_corner_away_from_the_route_is_ignored(self):
        leg = self._leg(1, self.line, 0.2, 0.8)
        self.assertEqual(
            self._keys([leg], {1: self.line}, [(123.902, 10.3004)]),
            [(1, 0.2, 0.8)],
        )

    def test_reviewed_evidence_walking_limits_and_other_routes_keep_a_spot(self):
        leg = self._leg(1, self.line, 0.2, 0.8)
        corners = [(123.9024, 10.300)]
        self.assertAlmostEqual(self._keys([leg], {1: self.line}, corners)[0][1], 0.24, places=6)
        key = access_location_key(1, leg.boarding_position, AccessUse.BOARDING)
        self.assertEqual(
            self._keys([leg], {1: self.line}, corners, evidence={key: object()}),
            [(1, 0.2, 0.8)],
        )
        self.assertEqual(
            self._keys([leg], {1: self.line}, corners, maximum_access_meters=20),
            [(1, 0.2, 0.8)],
        )
        # This interchangeable route turns away before the corner.
        turning = LineString((123.900, 10.300), (123.902, 10.300), (123.902, 10.310), srid=4326)
        other = self._leg(2, turning, 0.166, 0.9)
        self.assertEqual(
            self._keys([leg], {1: self.line, 2: turning}, corners, alternatives=[(other,)]),
            [(1, 0.2, 0.8)],
        )

    def test_another_route_must_pass_the_corner_on_the_same_part_of_its_ride(self):
        leg = self._leg(1, self.line, 0.2, 0.8)
        corners = [(123.9025, 10.300)]
        straight = self._leg(2, self.line, 0.2, 0.8)
        self.assertAlmostEqual(
            self._keys([leg], {1: self.line, 2: self.line}, corners, alternatives=[(straight,)])[0][1],
            0.25,
            places=6,
        )
        # This route turns off first and meets the corner only on its way back.
        returning = LineString(
            (123.900, 10.300), (123.902, 10.300), (123.902, 10.302), (123.910, 10.302),
            (123.910, 10.3001), (123.9022, 10.3001), srid=4326,
        )
        fraction = 0.002 / returning.length
        other = self._leg(2, returning, fraction, 0.6)
        self.assertEqual(
            self._keys([leg], {1: self.line, 2: returning}, corners, alternatives=[(other,)]),
            [(1, 0.2, 0.8)],
        )

    def test_short_interchangeable_rides_keep_their_spots(self):
        leg = self._leg(1, self.line, 0.2, 0.3)
        other = self._leg(2, self.line, 0.2, 0.3)
        self.assertEqual(
            self._keys(
                [leg], {1: self.line, 2: self.line}, [(123.9022, 10.300)], alternatives=[(other,)],
            ),
            [(1, 0.2, 0.3)],
        )

    def test_transfer_moves_only_when_both_routes_meet_the_corner(self):
        crossing = LineString((123.905, 10.299), (123.905, 10.309), srid=4326)
        lines = {1: self.line, 2: crossing}
        legs = [self._leg(1, self.line, 0.1, 0.46), self._leg(2, crossing, 0.13, 0.9)]
        first, second = self._keys(legs, lines, [(123.905, 10.300)])
        self.assertAlmostEqual(first[2], 0.5, places=6)
        self.assertAlmostEqual(second[1], 0.1, places=6)
        self.assertEqual(
            self._keys(legs, lines, [(123.9042, 10.300)]),
            [(1, 0.1, 0.46), (2, 0.13, 0.9)],
        )

    def test_looping_route_stays_on_the_pass_in_use(self):
        loop = LineString(
            (123.900, 10.300), (123.910, 10.300), (123.910, 10.301), (123.900, 10.301),
            (123.900, 10.3001), (123.910, 10.3001), srid=4326,
        )
        fraction = loop.project_normalized(Point(123.905, 10.300))
        leg = self._leg(1, loop, fraction, 0.6)
        ((_, boarding, _),) = self._keys([leg], {1: loop}, [(123.9053, 10.3001)])
        self.assertLess(abs(boarding - fraction), 0.02)

    def test_very_short_ride_never_reverses(self):
        leg = self._leg(1, self.line, 0.50, 0.53)
        self.assertEqual(
            self._keys([leg], {1: self.line}, [(123.9051, 10.300)]),
            [(1, 0.50, 0.53)],
        )
