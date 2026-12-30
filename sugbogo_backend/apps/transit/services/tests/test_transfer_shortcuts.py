"""Check that reused connections and early exclusions never change what a search returns."""

import math
import random
from dataclasses import replace
from types import SimpleNamespace
from unittest.mock import Mock, patch

from django.contrib.gis.geos import LineString, Point
from django.test import SimpleTestCase, TestCase

from apps.transit.services import coordinate_journey_service as journeys
from apps.transit.services.coordinate_journey_service import (
    CoordinateJourneySearchLimits,
    CoordinateJourneySearchProgress,
    CoordinateJourneyService,
)
from apps.transit.services.route_connection_service import RouteConnection, TransferValidationStatus
from apps.transit.services.stored_route_position_service import StoredRoutePosition
from apps.transit.services.tests.test_development_connection_graph_index import GraphIndexFixture
from apps.transit.services.transfer_connection_cache_service import (
    PairConnections,
    TransferConnectionCache,
    transfer_connections,
)


def link(alighting, boarding, status=TransferValidationStatus.PROVISIONAL):
    return RouteConnection(
        from_variant_id=1,
        to_variant_id=2,
        alighting_position=StoredRoutePosition.from_coordinates(123.9 + alighting / 7, 10.3, alighting),
        boarding_position=StoredRoutePosition.from_coordinates(123.9, 10.3 + boarding / 7, boarding),
        straight_line_distance_meters=40 + alighting,
        validation_status=status,
    )


class TransferConnectionCacheTests(SimpleTestCase):
    def test_keeps_exact_values_order_and_rounded_bounds(self):
        links = [
            link(0.1, 0.9),
            link(0.5, 0.2, TransferValidationStatus.PEDESTRIAN_VALIDATED),
            link(0.5 + 1e-14, 0.7),
            link(0.8, 0.4),
        ]
        pair = PairConnections(links)
        self.assertEqual(list(pair.links(1, 2)), links)
        # Positions within the rounding used by the graph readers stay together at a bound.
        self.assertEqual(list(pair.links(1, 2, earliest_alighting=0.5 + 5e-15)), links[1:])
        self.assertEqual(list(pair.links(1, 2, latest_boarding=0.4)), [links[1], links[3]])
        self.assertEqual(
            list(pair.links(1, 2, earliest_alighting=0.6, latest_boarding=0.3)), [],
        )

    def test_loads_a_key_once_and_a_new_key_again(self):
        cache = TransferConnectionCache()
        load = Mock(side_effect=lambda: [link(0.1, 0.2)])
        self.assertIs(cache.get("first", load), cache.get("first", load))
        load.assert_called_once()
        cache.get("second", load)
        self.assertEqual(load.call_count, 2)

    def test_failed_load_is_not_saved(self):
        cache = TransferConnectionCache()
        with self.assertRaises(ValueError):
            cache.get("pair", Mock(side_effect=ValueError))
        self.assertEqual(len(cache.get("pair", lambda: [link(0.1, 0.2)])), 1)

    def test_drops_the_least_recently_used_pairs(self):
        cache = TransferConnectionCache(maximum_connections=4)
        load = Mock(side_effect=lambda: [link(0.1, 0.2), link(0.3, 0.4)])
        for key in ("a", "b", "a", "c"):
            cache.get(key, load)
        self.assertEqual(load.call_count, 3)
        cache.get("a", load)
        self.assertEqual(load.call_count, 3)
        cache.get("b", load)
        self.assertEqual(load.call_count, 4)


class ContenderTests(SimpleTestCase):
    """Compare early exclusion with ranking every request by its exact distance."""

    def test_random_requests_give_the_same_shortlist(self):
        source = random.Random(31)
        codes = {variant_id: chr(65 + variant_id // 2) for variant_id in range(12)}
        dropped = 0
        for case in range(300):
            tolerance = source.choice((0.0, 0.5, 30.0))
            variants = source.randint(2, 12)
            exact = {}
            ride_limits = {}
            requests = []
            for index in range(source.randint(0, 120)):
                rides = []
                for depth in range(source.choice((2, 2, 3))):
                    key = (source.randrange(variants), index if source.random() < 0.7 else depth, 1.0)
                    # Whole numbers create equal costs, which the ride and position must decide.
                    exact.setdefault(key, float(source.randint(1, 40) * 50))
                    middle = exact[key] + source.uniform(-tolerance, tolerance)
                    ride_limits[key] = (middle - tolerance, middle + tolerance)
                    rides.append(key)
                requests.append((SimpleNamespace(
                    index=index,
                    keys=tuple(rides),
                    access_distance_meters=float(source.randint(0, 5) * 100),
                    egress_distance_meters=0.0,
                    transfers=(SimpleNamespace(straight_line_distance_meters=20.0),) * (len(rides) - 1),
                ), tuple(rides)))

            def journey(request):
                """Rank a request by its exact distances, as the search does after measuring it."""
                meters = sum(exact[key] for key in request.keys)
                return SimpleNamespace(
                    index=request.index,
                    transfers=request.transfers,
                    total_ride_distance_meters=meters,
                    ranking_cost_meters=journeys.journey_ranking_cost_meters(
                        walking_distance_meters=request.access_distance_meters + 20.0 * len(request.transfers),
                        ride_distance_meters=meters,
                        transfer_penalty_meters=100.0 * len(request.transfers),
                    ),
                    ride_legs=tuple(
                        SimpleNamespace(
                            variant_id=key[0],
                            jeepney_route_code=codes[key[0]],
                            boarding_position=SimpleNamespace(fraction=key[1]),
                            alighting_position=SimpleNamespace(fraction=key[2]),
                        )
                        for key in request.keys
                    ),
                )

            for limit in (1, 3, 21):
                kept = journeys._contenders(
                    requests,
                    ride_limits=ride_limits,
                    route_codes=codes,
                    transfer_penalty_meters=100.0,
                    limit=limit,
                )
                dropped += len(requests) - len(kept)
                options = {"limit": limit, "diversify_corridors": False, "separate_direct_journeys": True}
                with self.subTest(case=case, limit=limit):
                    self.assertEqual(
                        [item.index for item in journeys._shortlist([journey(item) for item in kept], **options)],
                        [
                            item.index
                            for item in journeys._shortlist([journey(item) for item, _ in requests], **options)
                        ],
                    )
        self.assertGreater(dropped, 1000)


class IndexedShortcutTests(GraphIndexFixture, TestCase):
    """Search a small verified graph with and without the shortcuts."""

    def setUp(self):
        super().setUp()
        transfer_connections.clear()
        self.addCleanup(transfer_connections.clear)

    def search(self, index, **changes):
        progress = CoordinateJourneySearchProgress()
        results = CoordinateJourneyService.search(**{
            "origin": self.origin,
            "destination": Point(123.915, 10.317, srid=4326),
            "route_geometries": self.routes,
            "route_codes": self.codes,
            "connection_index": index,
            "allow_provisional_transfers": True,
            "limits": CoordinateJourneySearchLimits(
                maximum_access_distance_meters=20, maximum_egress_distance_meters=20, maximum_journeys=1,
            ),
            "separate_direct_journeys": True,
            "progress": progress,
            **changes,
        })
        return results, progress

    def test_early_exclusion_keeps_results_and_counters(self):
        index = self.publish()
        with patch.object(
            journeys, "_contenders", side_effect=lambda requests, **options: [item for item, _ in requests],
        ):
            expected, complete = self.search(index)
        self.assertTrue(expected)
        for minimum in (25.0, expected[0].ride_legs[0].ride_distance_meters):
            # The second minimum equals a measured ride, so an estimate alone cannot decide it.
            limits = CoordinateJourneySearchLimits(
                maximum_access_distance_meters=20,
                maximum_egress_distance_meters=20,
                maximum_journeys=1,
                minimum_ride_distance_meters=minimum,
            )
            with self.subTest(minimum=minimum):
                actual, progress = self.search(index, limits=limits)
                self.assertEqual(actual, expected)
                self.assertEqual(progress.transfer_options, complete.transfer_options)
                self.assertEqual(progress.incomplete_reason, complete.incomplete_reason)
        self.assertGreater(complete.directional.validated_journeys[1], 1)

    def test_second_search_does_not_read_the_graph_again(self):
        index = self.publish()
        first, before = self.search(index)
        with patch.object(index, "read_block", side_effect=AssertionError("Read again.")):
            second, after = self.search(index)
        self.assertEqual(first, second)
        self.assertEqual(before.directional, after.directional)

    def test_changed_graph_files_are_rejected_after_a_saved_search(self):
        index = self.publish()
        self.search(index)
        graph = index._source.graph_path
        graph.write_bytes(graph.read_bytes() + b"\n")
        with self.assertRaisesMessage(ValueError, "Graph artifacts changed"):
            self.search(index)

    def test_changed_route_or_limit_does_not_use_saved_connections(self):
        index = self.publish()
        found, _ = self.search(index)
        self.assertTrue(found)
        moved = LineString((123.900, 10.3101), (123.920, 10.3101), srid=4326)
        with patch.object(index, "validate_network"):
            # The stored transfer spots are not on the moved line, so its checks must run again.
            self.assertEqual(self.search(index, route_geometries={**self.routes, 1: moved})[0], [])
        strict = replace(
            CoordinateJourneySearchLimits(), maximum_provisional_transfer_distance_meters=math.ulp(1.0),
        )
        self.assertEqual(self.search(index, limits=strict)[1].directional.eligible_connections, 1)
