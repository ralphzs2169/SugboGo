from dataclasses import replace
from unittest.mock import patch

from django.contrib.gis.geos import LineString, Point
from django.db import OperationalError, connection
from django.test import TestCase
from rest_framework.exceptions import ValidationError

from apps.transit.services import route_connection_service
from apps.transit.constants import (
    BOARDING_WAIT_MINUTES,
    RIDE_COST_PER_METER,
    RIDE_METERS_PER_MINUTE,
    TRANSFER_PENALTY_METERS,
)
from apps.transit.services.coordinate_journey_service import (
    CoordinateJourneySearchLimits,
    CoordinateJourneySearchProgress,
    CoordinateJourneyService,
)
from apps.transit.services.coordinate_route_matching_service import RoutePosition
from apps.transit.services.route_connection_service import (
    RouteConnectionService,
    RouteConnectionBudgetExceeded,
    RouteConnectionDiscoveryProgress,
    TransferValidationStatus,
)


def _point(
    x,
    y,
):
    return Point(123.900 + x, 10.310 + y, srid=4326)


def _line(*coordinates):
    return LineString(
        [
            _point(*coordinate).coords
            for coordinate in coordinates
        ],
        srid=4326,
    )


class RouteConnectionDiscoveryTests(TestCase):
    def test_spatial_grid_matches_exhaustive_segment_discovery(self):
        networks = [
            {
                1: _line((0, 0), (0.010, 0)),
                2: _line((0.003, -0.002), (0.003, 0.002), (0.007, 0.002), (0.007, -0.002)),
            },
            {
                1: _line((0, 0), (0.004, 0), (0.010, 0)),
                2: _line((0, 0.0003), (0.004, 0.0003), (0.010, 0.0003)),
                3: _line((0.002, 0), (0.006, 0), (0.008, 0)),
            },
            {
                1: _line((0, 0), (0.008, 0), (0.008, 0.004), (0, 0.004), (0, 0)),
                2: _line((0.002, -0.002), (0.002, 0.006)),
                3: _line((0.006, 0.006), (0.006, -0.002)),
            },
            {
                1: _line((0, 0), (0, 0), (0.004, 0), (0.004, 0), (0.008, 0)),
                2: _line((0.003, -0.002), (0.003, 0.002)),
                3: _line((0, 0), (0, 0), (0.004, 0), (0.004, 0), (0.008, 0)),
            },
            {
                1: LineString((10, 70), (10.01, 70), srid=4326),
                2: LineString((10, 70.0005), (10.01, 70.0005), srid=4326),
            },
        ]

        def exhaustive(
            segments,
            eligible_route_pairs,
            radius_meters,
            maximum_work,
            progress,
        ):
            for first, a in enumerate(segments):
                for second in range(first + 1, len(segments)):
                    b = segments[second]
                    if (a.variant_id, b.variant_id) in eligible_route_pairs:
                        yield first, second

        for routes in networks:
            with self.subTest(routes=tuple(routes)):
                actual = RouteConnectionService.discover(route_geometries=routes)
                with patch(
                    "apps.transit.services.route_connection_service._candidate_segment_pairs",
                    side_effect=exhaustive,
                ):
                    expected = RouteConnectionService.discover(route_geometries=routes)
                self.assertEqual(actual, expected)
                self.assertEqual(
                    actual,
                    RouteConnectionService.discover(route_geometries=dict(reversed(list(routes.items())))),
                )

    def test_distant_segments_are_pruned_before_exact_checks(self):
        progress = RouteConnectionDiscoveryProgress()
        routes = {
            index: _line((index * 0.02, 0), (index * 0.02 + 0.001, 0))
            for index in range(1, 15)
        }
        self.assertEqual(
            RouteConnectionService.discover(route_geometries=routes, progress=progress),
            [],
        )
        self.assertEqual(progress.route_pair_candidates, 91)
        self.assertEqual(progress.broad_phase_segment_candidates, 0)
        self.assertEqual(progress.exact_spatial_checks, 0)

    def test_broad_phase_budget_fails_explicitly_before_sql(self):
        progress = RouteConnectionDiscoveryProgress()
        with self.assertNumQueries(0):
            with self.assertRaises(RouteConnectionBudgetExceeded):
                RouteConnectionService.discover(
                    route_geometries={
                        1: _line((0, 0), (0.010, 0)),
                        2: _line((0.005, -0.001), (0.005, 0.001)),
                    },
                    maximum_broad_phase_work=1,
                    progress=progress,
                )
        self.assertEqual(progress.stop_reason, "broad_phase_budget")

    def test_polar_and_wrapped_bounds_stop_explicitly_instead_of_losing_connections(self):
        for first, second in (
            (
                LineString((179.999, 0), (179.999, 0.001), srid=4326),
                LineString((-179.999, 0), (-179.999, 0.001), srid=4326),
            ),
            (
                LineString((0, 89.9999), (1, 89.9999), srid=4326),
                LineString((2, 89.9999), (3, 89.9999), srid=4326),
            ),
        ):
            progress = RouteConnectionDiscoveryProgress()
            with self.assertRaises(RouteConnectionBudgetExceeded):
                RouteConnectionService.discover(
                    route_geometries={1: first, 2: second},
                    maximum_transfer_distance_meters=300,
                    maximum_broad_phase_work=100,
                    progress=progress,
                )
            self.assertEqual(progress.stop_reason, "broad_phase_budget")

    def test_same_code_variants_do_not_consume_the_segment_pair_budget(self):
        routes = {
            1: _line((0, 0), (0.005, 0), (0.010, 0)),
            2: _line((0.010, 0), (0.005, 0), (0, 0)),
        }

        self.assertEqual(
            RouteConnectionService.discover(
                route_geometries=routes,
                route_codes={1: "A", 2: "A"},
                maximum_segment_pairs=1,
            ),
            [],
        )

    def test_separate_crossings_produce_distinct_provisional_connections(self):
        routes = {
            1: _line((0, 0), (0.010, 0)),
            2: _line((0.003, -0.005), (0.003, 0.005), (0.007, 0.005), (0.007, -0.005)),
        }

        connections = RouteConnectionService.discover(
            route_geometries=routes,
            maximum_transfer_distance_meters=15,
            maximum_candidates_per_area=1,
        )
        forward = [
            link
            for link in connections
            if link.from_variant_id == 1
        ]

        self.assertEqual(len(forward), 2)
        self.assertAlmostEqual(forward[0].alighting_position.fraction, 0.3)
        self.assertAlmostEqual(forward[1].alighting_position.fraction, 0.7)
        self.assertLess(forward[0].boarding_position.fraction, forward[1].boarding_position.fraction)
        self.assertEqual(
            {
                (link.from_variant_id, link.to_variant_id)
                for link in connections
            },
            {(1, 2), (2, 1)},
        )
        for link in connections:
            self.assertAlmostEqual(link.straight_line_distance_meters, 0, places=4)
            self.assertEqual(link.validation_status, TransferValidationStatus.PROVISIONAL)

    def test_parallel_lines_produce_meter_based_links_across_the_corridor(self):
        routes = {
            1: _line((0, 0), (0.010, 0)),
            2: _line((0, 0.0003), (0.010, 0.0003)),
        }
        connections = RouteConnectionService.discover(
            route_geometries=routes,
            maximum_transfer_distance_meters=50,
            maximum_candidates_per_area=1,
        )

        self.assertFalse(routes[1].intersects(routes[2]))
        self.assertTrue(any(
            0.4 < link.alighting_position.fraction < 0.6
            for link in connections
        ))
        for link in connections:
            self.assertAlmostEqual(link.straight_line_distance_meters, 33.2, delta=0.5)
        self.assertEqual(
            RouteConnectionService.discover(
                route_geometries=routes,
                maximum_transfer_distance_meters=25,
            ),
            [],
        )

    def test_empty_invalid_disconnected_and_identical_routes_produce_no_connections(self):
        valid = _line((0, 0), (0.010, 0))
        for routes in (
            {},
            {1: valid, 2: _line((0, 0), (0, 0))},
            {1: valid, 2: _line((0, 0.010), (0.010, 0.010))},
            {1: valid, 2: valid.clone()},
        ):
            with self.subTest(routes=routes):
                self.assertEqual(
                    RouteConnectionService.discover(route_geometries=routes),
                    [],
                )

    def test_discovery_budget_fails_explicitly_before_returning_partial_connections(self):
        routes = {
            1: _line((0, 0), (0.010, 0)),
            2: _line((0.003, -0.005), (0.003, 0.005), (0.007, 0.005), (0.007, -0.005)),
        }

        with self.assertRaises(ValidationError) as context:
            RouteConnectionService.discover(
                route_geometries=routes,
                maximum_segment_pairs=1,
            )

        self.assertIn("connections", context.exception.detail)

    def test_selected_pair_consolidates_candidates_across_exact_batches(self):
        offsets = [
            index * 0.0002
            for index in range(12)
        ]
        routes = {
            1: _line(*[(x, 0) for x in offsets]),
            2: _line(*[(x, 0.0003) for x in reversed(offsets)]),
            3: _line((0, 0.02), (0.003, 0.02)),
        }
        progress = RouteConnectionDiscoveryProgress()
        expected = RouteConnectionService.discover(
            route_geometries=routes,
            maximum_candidates_per_area=1,
        )
        with patch.object(route_connection_service, "EXACT_CHECK_BATCH_SIZE", 3):
            result = RouteConnectionService.discover(
                route_geometries=routes,
                variant_pair=(2, 1),
                maximum_candidates_per_area=1,
                progress=progress,
            )

        self.assertTrue(expected)
        self.assertEqual(result, expected)
        self.assertEqual(progress.route_pair_candidates, 1)
        self.assertEqual(progress.segment_count, 22)
        self.assertGreater(progress.exact_spatial_checks, 3)
        self.assertGreater(progress.reused_connection_positions, 0)

    def test_reused_exact_checks_preserve_distinct_visits_to_the_same_point(self):
        routes = {
            1: _line(
                (-0.002, 0),
                (0.002, 0),
                (0.002, 0.003),
                (-0.002, 0.003),
                (-0.002, 0),
                (0.002, 0),
            ),
            2: _line((0, -0.002), (0, 0.002)),
        }
        progress = RouteConnectionDiscoveryProgress()
        with patch.object(route_connection_service, "EXACT_CHECK_BATCH_SIZE", 1):
            links = RouteConnectionService.discover(
                route_geometries=routes,
                variant_pair=(1, 2),
                progress=progress,
            )
        crossings = [
            link
            for link in links
            if (
                link.from_variant_id == 1
                and link.straight_line_distance_meters == 0
            )
        ]

        self.assertGreater(progress.reused_exact_spatial_checks, 0)
        self.assertEqual(
            progress.exact_spatial_checks + progress.reused_exact_spatial_checks,
            progress.broad_phase_segment_candidates,
        )
        self.assertEqual(len(crossings), 2)
        self.assertEqual(crossings[0].alighting_position.point, crossings[1].alighting_position.point)
        self.assertLess(
            crossings[0].alighting_position.fraction,
            crossings[1].alighting_position.fraction,
        )
        self.assertEqual(crossings[0].boarding_position, crossings[1].boarding_position)

        journeys = CoordinateJourneyService.search(
            origin=_point(0.002, 0.002),
            destination=_point(0, 0.0018),
            route_geometries=routes,
            route_codes={1: "A", 2: "B"},
            connections=links,
            allow_provisional_transfers=True,
            limits=CoordinateJourneySearchLimits(
                max_transfers=1,
                maximum_access_distance_meters=20,
                maximum_egress_distance_meters=20,
            ),
        )
        self.assertTrue(journeys)
        self.assertEqual(journeys[0].transfers, (crossings[1],))

    def test_selected_pair_cannot_complete_when_reused_occurrences_exceed_the_budget(self):
        routes = {
            1: _line(
                (-0.002, 0),
                (0.002, 0),
                (0.002, 0.003),
                (-0.002, 0.003),
                (-0.002, 0),
                (0.002, 0),
            ),
            2: _line((0, -0.001), (0, 0.001)),
        }
        progress = RouteConnectionDiscoveryProgress()
        with self.assertRaises(RouteConnectionBudgetExceeded) as context:
            RouteConnectionService.discover(
                route_geometries=routes,
                variant_pair=(1, 2),
                maximum_segment_pairs=1,
                progress=progress,
            )

        self.assertEqual(context.exception.reason, "segment_pair_budget")
        self.assertEqual(progress.stop_reason, "segment_pair_budget")
        self.assertEqual(progress.accepted_segment_pairs, 2)
        self.assertGreater(progress.reused_exact_spatial_checks, 0)
        self.assertEqual(progress.retained_connections, 0)

    def test_selected_pair_requires_two_usable_known_variants(self):
        routes = {
            1: _line((0, 0), (0.01, 0)),
            2: _line((0, 0), (0, 0)),
        }
        for pair in ((1, 1), (1, 3), (1, 2)):
            with self.subTest(pair=pair):
                with self.assertRaises(ValidationError) as context:
                    RouteConnectionService.discover(
                        route_geometries=routes,
                        variant_pair=pair,
                    )
                self.assertIn("variant_pair", context.exception.detail)

    def test_reused_exact_checks_keep_the_geographic_threshold_at_120_meters(self):
        crossing = _point(0, 0)
        source = _line((-0.003, 0), (0, 0), (0.003, 0))
        other_source = _line((-0.004, 0), (-0.003, 0), (0, 0), (0.003, 0))
        with connection.cursor() as cursor:
            cursor.execute(
                """
                WITH projected AS (
                    SELECT ST_Project(%s::geography, distance, 0) AS closest,
                        ST_Project(%s::geography, distance + 100, 0) AS farthest
                    FROM unnest(%s::float8[]) AS inputs(distance)
                )
                SELECT ST_Y(closest::geometry), ST_Y(farthest::geometry),
                    ST_DWithin(%s::geography, closest, 120)
                FROM projected
                """,
                [crossing.ewkt, crossing.ewkt, [119.99, 120.0, 120.01], crossing.ewkt],
            )
            projected = cursor.fetchall()

        for closest, farthest, within in projected:
            with self.subTest(closest=closest):
                target = LineString(
                    (crossing.x, closest),
                    (crossing.x, farthest),
                    srid=4326,
                )
                progress = RouteConnectionDiscoveryProgress()
                links = RouteConnectionService.discover(
                    route_geometries={1: source, 2: other_source, 3: target},
                    route_codes={1: "A", 2: "A", 3: "B"},
                    progress=progress,
                )
                self.assertEqual(bool(links), within)
                self.assertGreater(progress.reused_exact_spatial_checks, 0)


class CoordinateJourneyServiceTests(TestCase):
    def setUp(self):
        self.routes = {
            1: _line((0, 0), (0.010, 0)),
            2: _line((0.010, 0), (0.010, 0.010)),
            3: _line((0.010, 0.010), (0.020, 0.010)),
            4: _line((0.020, 0.010), (0.020, 0.020)),
        }
        self.limits = CoordinateJourneySearchLimits(
            maximum_access_distance_meters=45,
            maximum_egress_distance_meters=45,
        )
        self.origin = _point(0.001, 0)

    def _search(
        self,
        destination,
        *,
        routes=None,
        codes=None,
        origin=None,
        connections=None,
        provisional=False,
        **limits,
    ):
        if routes is None:
            routes = self.routes
        if codes is None:
            codes = {
                variant_id: str(variant_id)
                for variant_id in routes
            }
        if origin is None:
            origin = self.origin
        return CoordinateJourneyService.search(
            origin=origin,
            destination=destination,
            route_geometries=routes,
            route_codes=codes,
            connections=connections,
            allow_provisional_transfers=provisional,
            limits=replace(self.limits, **limits),
        )

    def _approved_connections(self):
        return [
            replace(
                connection,
                validation_status=TransferValidationStatus.PEDESTRIAN_VALIDATED,
            )
            for connection in RouteConnectionService.discover(route_geometries=self.routes)
        ]

    def _assert_rides(
        self,
        journey,
        variant_ids,
    ):
        self.assertEqual([leg.variant_id for leg in journey.ride_legs], variant_ids)
        self.assertEqual(journey.transfer_count, len(variant_ids) - 1)
        self.assertAlmostEqual(
            journey.total_ride_distance_meters,
            sum(leg.ride_distance_meters for leg in journey.ride_legs),
        )
        for leg in journey.ride_legs:
            self.assertLess(leg.boarding_position.fraction, leg.alighting_position.fraction)
            self.assertGreaterEqual(leg.ride_distance_meters, self.limits.minimum_ride_distance_meters)
            self.assertEqual(leg.ride_geometry.srid, 4326)
        for index, transfer in enumerate(journey.transfers):
            before = journey.ride_legs[index]
            after = journey.ride_legs[index + 1]
            self.assertEqual(before.alighting_position, transfer.alighting_position)
            self.assertEqual(after.boarding_position, transfer.boarding_position)

    def test_direct_journey_returns_an_ordered_centerline_ride(self):
        (journey,) = self._search(_point(0.008, 0), max_transfers=0)
        self._assert_rides(journey, [1])
        self.assertEqual(journey.ride_legs[0].jeepney_route_code, "1")
        self.assertAlmostEqual(journey.ride_legs[0].boarding_position.fraction, 0.1)
        self.assertAlmostEqual(journey.ride_legs[0].alighting_position.fraction, 0.8)
        self.assertAlmostEqual(
            journey.ranking_cost_meters,
            journey.total_ride_distance_meters * RIDE_COST_PER_METER,
        )
        self.assertAlmostEqual(
            journey.estimated_minutes,
            BOARDING_WAIT_MINUTES + journey.total_ride_distance_meters / RIDE_METERS_PER_MINUTE,
        )

    def test_direct_result_is_identical_at_every_transfer_limit(self):
        expected = self._search(_point(0.008, 0), max_transfers=0)
        for maximum in (0, 1, 2):
            journeys = self._search(
                _point(0.008, 0),
                max_transfers=maximum,
                provisional=True,
            )
            self.assertEqual(
                [journey for journey in journeys if not journey.transfers],
                expected,
            )

    def test_actual_sql_timeout_preserves_measured_direct_results_and_transaction(self):
        for maximum in (1, 2):
            progress = CoordinateJourneySearchProgress()

            def cancelled_discovery(**kwargs):
                self.assertEqual(progress.destination_options, {0: 1})
                with connection.cursor() as cursor:
                    cursor.execute("SET LOCAL statement_timeout = '1ms'")
                    cursor.execute("SELECT pg_sleep(0.05)")

            with patch.object(
                RouteConnectionService,
                "discover",
                side_effect=cancelled_discovery,
            ):
                journeys = CoordinateJourneyService.search(
                    origin=self.origin,
                    destination=_point(0.008, 0),
                    route_geometries=self.routes,
                    route_codes={identifier: str(identifier) for identifier in self.routes},
                    allow_provisional_transfers=True,
                    limits=replace(self.limits, max_transfers=maximum),
                    progress=progress,
                )
            self.assertEqual(len(journeys), 1)
            self._assert_rides(journeys[0], [1])
            self.assertEqual(progress.incomplete_reason, "connection_budget")
            self.assertEqual(progress.connection_discovery.stop_reason, "sql_cancelled")
            with connection.cursor() as cursor:
                cursor.execute("SELECT 42")
                self.assertEqual(cursor.fetchone(), (42,))

    def test_pair_and_broad_phase_failures_preserve_direct_results(self):
        for reason in ("segment_pair_budget", "broad_phase_budget"):
            progress = CoordinateJourneySearchProgress()

            def exhausted_discovery(**kwargs):
                kwargs["progress"].stop_reason = reason
                raise RouteConnectionBudgetExceeded()

            with patch.object(
                RouteConnectionService,
                "discover",
                side_effect=exhausted_discovery,
            ):
                journeys = CoordinateJourneyService.search(
                    origin=self.origin,
                    destination=_point(0.008, 0),
                    route_geometries=self.routes,
                    route_codes={identifier: str(identifier) for identifier in self.routes},
                    allow_provisional_transfers=True,
                    limits=self.limits,
                    progress=progress,
                )
            self.assertEqual(len(journeys), 1)
            self._assert_rides(journeys[0], [1])
            self.assertEqual(progress.incomplete_reason, "connection_budget")
            self.assertEqual(progress.connection_discovery.stop_reason, reason)

    def test_unrelated_database_failure_is_not_suppressed(self):
        with patch.object(
            RouteConnectionService,
            "discover",
            side_effect=OperationalError("Synthetic connection failure"),
        ):
            with self.assertRaises(OperationalError):
                CoordinateJourneyService.search(
                    origin=self.origin,
                    destination=_point(0.008, 0),
                    route_geometries=self.routes,
                    route_codes={identifier: str(identifier) for identifier in self.routes},
                    allow_provisional_transfers=True,
                    progress=CoordinateJourneySearchProgress(),
                )

    def test_direct_and_transfer_stages_share_the_same_work_budget(self):
        progress = CoordinateJourneySearchProgress()
        journeys = CoordinateJourneyService.search(
            origin=self.origin,
            destination=_point(0.0098, 0.0004),
            route_geometries=self.routes,
            route_codes={identifier: str(identifier) for identifier in self.routes},
            allow_provisional_transfers=True,
            limits=replace(self.limits, maximum_search_work=1),
            progress=progress,
        )
        self.assertEqual(len(journeys), 1)
        self._assert_rides(journeys[0], [1])
        self.assertEqual(progress.destination_options, {0: 1})
        self.assertEqual(progress.transfer_options, {})
        self.assertEqual(progress.incomplete_reason, "candidate_budget")

    def test_approved_one_and_two_transfer_journeys_use_every_ordered_ride(self):
        approved = self._approved_connections()
        (one_transfer,) = self._search(
            _point(0.010, 0.008),
            connections=approved,
            max_transfers=1,
        )
        (two_transfers,) = self._search(_point(0.017, 0.010), connections=approved)

        self._assert_rides(one_transfer, [1, 2])
        self._assert_rides(two_transfers, [1, 2, 3])
        self.assertFalse(two_transfers.has_provisional_transfers)
        self.assertEqual(
            [link.validation_status for link in two_transfers.transfers],
            [TransferValidationStatus.PEDESTRIAN_VALIDATED] * 2,
        )
        self.assertAlmostEqual(two_transfers.approximate_total_walking_distance_meters, 0)
        self.assertEqual(two_transfers.transfer_penalty_meters, 2 * TRANSFER_PENALTY_METERS)

    def test_transfer_limit_blocks_otherwise_reachable_routes(self):
        approved = self._approved_connections()
        self.assertIn((3, 4), {
            (link.from_variant_id, link.to_variant_id)
            for link in approved
        })
        for transfer_limit, destination in (
            (0, _point(0.010, 0.008)),
            (1, _point(0.017, 0.010)),
            (2, _point(0.020, 0.019)),
        ):
            with self.subTest(transfer_limit=transfer_limit):
                self.assertEqual(
                    self._search(
                        destination,
                        connections=approved,
                        max_transfers=transfer_limit,
                    ),
                    [],
                )
        with self.assertRaises(ValidationError):
            self._search(_point(0.020, 0.019), max_transfers=3)

    def test_reverse_riding_and_wrong_intermediate_order_are_rejected(self):
        self.assertEqual(
            self._search(
                _point(0.001, 0),
                origin=_point(0.009, 0),
                max_transfers=0,
            ),
            [],
        )

        routes = {
            1: self.routes[1],
            2: _line((0.010, 0.013), (0.010, -0.003)),
            3: self.routes[3],
        }
        connections = RouteConnectionService.discover(
            route_geometries=routes,
            maximum_transfer_distance_meters=15,
        )
        enter = next(link for link in connections if (link.from_variant_id, link.to_variant_id) == (1, 2))
        leave = next(link for link in connections if (link.from_variant_id, link.to_variant_id) == (2, 3))
        self.assertGreater(enter.boarding_position.fraction, leave.alighting_position.fraction)
        self.assertEqual(
            self._search(
                _point(0.017, 0.010),
                routes=routes,
                connections=connections,
                provisional=True,
            ),
            [],
        )

    def test_candidate_with_a_short_or_zero_length_ride_is_rejected(self):
        self.assertEqual(self._search(self.origin, max_transfers=0), [])
        self.assertEqual(
            self._search(
                _point(0.010, 0.008),
                origin=_point(0.0099, 0),
                provisional=True,
                maximum_access_distance_meters=5,
            ),
            [],
        )

        routes = {
            1: self.routes[1],
            2: _line((0.010, -0.005), (0.010, 0.005)),
            3: _line((0.010, 0), (0.020, 0.002)),
        }
        links = [
            link
            for link in RouteConnectionService.discover(
                route_geometries=routes,
                maximum_transfer_distance_meters=15,
            )
            if (link.from_variant_id, link.to_variant_id) in {(1, 2), (2, 3)}
        ]
        self.assertEqual(len(links), 2)
        self.assertAlmostEqual(links[0].boarding_position.fraction, links[1].alighting_position.fraction)
        self.assertEqual(
            self._search(
                _point(0.019, 0.0018),
                routes=routes,
                connections=links,
                provisional=True,
            ),
            [],
        )

    def test_repeated_variants_and_same_code_transfers_are_discarded(self):
        routes = {
            1: self.routes[1],
            2: _line((0.008, 0), (0.008, 0.003), (0.002, 0.003), (0.002, 0)),
        }
        cycle_links = RouteConnectionService.discover(route_geometries=routes)
        self.assertTrue(any(
            link.from_variant_id == 2 and link.to_variant_id == 1
            for link in cycle_links
        ))
        self.assertEqual(
            self._search(
                _point(0.004, 0),
                origin=_point(0.006, 0),
                routes=routes,
                connections=cycle_links,
                provisional=True,
            ),
            [],
        )
        self.assertEqual(
            self._search(
                _point(0.010, 0.008),
                routes={1: self.routes[1], 2: self.routes[2]},
                codes={1: "A", 2: "A"},
                provisional=True,
            ),
            [],
        )

    def test_non_nearest_connection_survives_area_and_result_limits(self):
        routes = {
            1: _line((0, 0), (0.013, 0)),
            2: _line((0.003, -0.002), (0.003, 0.003), (0.008, 0.003), (0.010, 0.00035), (0.014, 0.005)),
        }
        connections = RouteConnectionService.discover(
            route_geometries=routes,
            maximum_transfer_distance_meters=90,
            maximum_candidates_per_area=1,
        )
        origin = _point(0.005, 0)
        nearest = min(
            (
                link
                for link in connections
                if link.from_variant_id == 1
            ),
            key=lambda link: link.straight_line_distance_meters,
        )
        self.assertLess(nearest.alighting_position.point.x, origin.x)

        (journey,) = self._search(
            _point(0.014, 0.005),
            origin=origin,
            routes=routes,
            connections=connections,
            provisional=True,
            maximum_journeys=1,
        )

        self._assert_rides(journey, [1, 2])
        self.assertGreater(journey.transfers[0].straight_line_distance_meters, 25)
        self.assertGreater(journey.transfers[0].alighting_position.point.x, origin.x)

    def test_two_usable_crossings_on_the_same_route_pair_remain_separate_itineraries(self):
        routes = {
            1: self.routes[1],
            2: _line((0.003, -0.005), (0.003, 0.005), (0.007, 0.005), (0.007, -0.005)),
        }
        connections = RouteConnectionService.discover(
            route_geometries=routes,
            maximum_transfer_distance_meters=15,
            maximum_candidates_per_area=1,
        )

        journeys = self._search(
            _point(0.007, -0.004),
            routes=routes,
            connections=connections,
            provisional=True,
        )

        self.assertEqual(len(journeys), 2)
        self.assertEqual(
            {
                round(journey.transfers[0].alighting_position.fraction, 2)
                for journey in journeys
            },
            {0.3, 0.7},
        )
        for journey in journeys:
            self._assert_rides(journey, [1, 2])

    def test_provisional_requires_opt_in_and_blocked_evidence_overrides_approval(self):
        destination = _point(0.010, 0.008)
        candidates = RouteConnectionService.discover(route_geometries=self.routes)
        self.assertEqual(self._search(destination, connections=candidates), [])

        (provisional,) = self._search(destination, provisional=True)
        self.assertTrue(provisional.has_provisional_transfers)
        self._assert_rides(provisional, [1, 2])
        link = provisional.transfers[0]
        approved = replace(link, validation_status=TransferValidationStatus.PEDESTRIAN_VALIDATED)
        blocked = replace(link, validation_status=TransferValidationStatus.NON_WALKABLE)

        (validated,) = self._search(destination, connections=[approved, link])
        self.assertFalse(validated.has_provisional_transfers)
        self.assertEqual(
            self._search(destination, connections=[link, blocked, approved], provisional=True),
            [],
        )

    def test_stale_or_unclassified_transfer_is_not_eligible(self):
        (journey,) = self._search(_point(0.010, 0.008), provisional=True)
        link = journey.transfers[0]
        stale = replace(
            link,
            boarding_position=RoutePosition(
                point=link.boarding_position.point,
                fraction=0.5,
            ),
        )
        unclassified = replace(link, validation_status=None)

        self.assertEqual(
            self._search(
                _point(0.010, 0.008),
                connections=[stale, unclassified],
                provisional=True,
            ),
            [],
        )

    def test_ranking_penalty_can_change_best_journey(self):
        routes = {
            1: self.routes[1],
            2: self.routes[2],
            3: _line((0, 0.001), (0.010, 0.001), (0.010, 0.010)),
        }
        approved = self._approved_connections()
        destination = _point(0.010, 0.008)
        for penalty, expected in (
            (0, [1, 2]),
            (200, [3]),
        ):
            with self.subTest(penalty=penalty):
                (best,) = self._search(
                    destination,
                    routes=routes,
                    connections=approved,
                    maximum_access_distance_meters=120,
                    maximum_journeys=1,
                    transfer_penalty_meters=penalty,
                )
                self._assert_rides(best, expected)
                self.assertAlmostEqual(
                    best.ranking_cost_meters,
                    best.approximate_total_walking_distance_meters
                    + best.total_ride_distance_meters * RIDE_COST_PER_METER
                    + penalty * best.transfer_count,
                )

    def test_shorter_ride_beats_a_detour_that_saves_little_walking(self):
        routes = {
            1: _line((0, 0.0005), (0.010, 0.0005)),
            2: _line((0.001, 0), (0.001, 0.020), (0.010, 0.020), (0.010, 0)),
        }
        shorter, detour = self._search(
            _point(0.010, 0),
            routes=routes,
            max_transfers=0,
            maximum_access_distance_meters=100,
            maximum_egress_distance_meters=100,
        )

        self._assert_rides(shorter, [1])
        self._assert_rides(detour, [2])
        self.assertGreater(
            shorter.approximate_total_walking_distance_meters,
            detour.approximate_total_walking_distance_meters,
        )

    def test_stable_ranking_uses_variant_identity_when_distances_tie(self):
        line = self.routes[1]
        destination = _point(0.008, 0)
        first = self._search(destination, routes={20: line, 10: line})
        second = self._search(destination, routes={10: line, 20: line})

        self.assertEqual(first, second)
        self.assertEqual([journey.ride_legs[0].variant_id for journey in first], [10, 20])

    def test_empty_and_invalid_networks_produce_no_journeys(self):
        for routes in (
            {},
            {1: _line((0, 0), (0, 0)), 2: _point(0, 0)},
        ):
            with self.subTest(routes=routes), self.assertNumQueries(0):
                self.assertEqual(self._search(_point(0.008, 0), routes=routes, provisional=True), [])

    def test_exceeding_work_budget_fails_explicitly(self):
        with self.assertRaises(ValidationError) as context:
            self._search(_point(0.017, 0.010), provisional=True, maximum_search_work=1)

        self.assertIn("search", context.exception.detail)

    def test_ordered_suffix_prunes_decoys_before_charging_for_viable_corridors(self):
        approved = self._approved_connections()
        second = next(
            link
            for link in approved
            if (link.from_variant_id, link.to_variant_id) == (2, 3)
        )
        decoys = [
            replace(
                second,
                boarding_position=RoutePosition(
                    point=self.routes[3].interpolate_normalized(fraction),
                    fraction=fraction,
                ),
            )
            for fraction in (0.9 + index / 1000 for index in range(50))
        ]
        progress = CoordinateJourneySearchProgress()
        journeys = CoordinateJourneyService.search(
            origin=self.origin,
            destination=_point(0.017, 0.010),
            route_geometries=self.routes,
            route_codes={variant_id: str(variant_id) for variant_id in self.routes},
            connections=[*decoys, *approved, second],
            limits=replace(self.limits, maximum_search_work=3),
            progress=progress,
        )

        (journey,) = journeys
        self._assert_rides(journey, [1, 2, 3])
        self.assertIsNone(progress.incomplete_reason)
        self.assertEqual(progress.transfer_options, {0: 1, 1: 1})
        self.assertEqual(progress.destination_options, {2: 1})
