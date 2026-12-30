"""Check that saved route values match PostGIS and are never used for a changed route."""

import random

from django.contrib.gis.geos import LineString, Point
from django.test import SimpleTestCase, TestCase

from apps.transit.services.coordinate_ride_measurement_service import measure_journey_rides
from apps.transit.services.coordinate_route_matching_service import (
    CoordinateRouteMatchingService,
    valid_route_geometries,
)
from apps.transit.services.prepared_route_service import _prepare, prepared_route, usable_route_geometries


def random_line(source, start, points, step):
    """Create a winding line whose segments are at most `step` degrees in each direction."""
    longitude, latitude = start
    coordinates = [start]
    for _ in range(points):
        longitude += source.uniform(-step / 4, step)
        latitude += source.uniform(-step / 2, step / 2)
        coordinates.append((longitude, latitude))
    return LineString(coordinates, srid=4326)


class PreparedRouteTests(SimpleTestCase):
    def setUp(self):
        _prepare.cache_clear()
        self.addCleanup(_prepare.cache_clear)
        self.line = LineString((123.90, 10.31), (123.91, 10.31), (123.92, 10.32), srid=4326)

    def test_same_contents_are_prepared_once(self):
        self.assertIs(prepared_route(self.line), prepared_route(self.line.clone()))
        self.assertEqual(_prepare.cache_info().misses, 1)

    def test_changed_contents_replace_saved_values(self):
        before = prepared_route(self.line)
        changed = self.line.clone()
        changed[1] = (123.91, 10.35)
        after = prepared_route(changed)
        self.assertIsNot(before, after)
        self.assertEqual(after.coordinates, changed.coords)
        self.assertGreater(after.meters_at(1), before.meters_at(1))
        reversed_line = LineString(self.line.coords[::-1], srid=4326)
        self.assertEqual(prepared_route(reversed_line).at(0), self.line.coords[-1])
        # The first line is still answered from its own values.
        self.assertIs(prepared_route(self.line), before)

    def test_text_and_coordinates_match_the_geometry_library(self):
        route = prepared_route(self.line)
        self.assertEqual(route.hexewkb, self.line.hexewkb.decode())
        self.assertEqual(route.coordinates, self.line.coords)
        for step in range(11):
            for actual, expected in zip(
                route.at(step / 10), self.line.interpolate_normalized(step / 10).coords, strict=True,
            ):
                self.assertAlmostEqual(actual, expected, places=12)

    def test_usable_lines_match_the_original_checks(self):
        lines = {
            1: self.line,
            2: LineString((123.9, 10.3), (123.9, 10.3), srid=4326),
            3: LineString((1000, 1000), (2000, 2000), srid=3857),
            4: LineString((123.9, 10.3, 1), (123.91, 10.31, 2), srid=4326),
            5: LineString((181, 10), (182, 10), srid=4326),
            6: LineString(srid=4326),
            7: LineString((123.9, 10.3), (123.91, 10.31)),
            8: Point(123.9, 10.3, srid=4326),
            9: None,
            # A line that crosses itself is usable, although it is not a valid stored path.
            10: LineString((0, 0), (1, 1), (1, 0), (0, 1), srid=4326),
        }
        self.assertEqual(usable_route_geometries(lines), valid_route_geometries(lines))
        self.assertEqual(set(usable_route_geometries(lines)), {1, 10})
        self.assertTrue(prepared_route(lines[1]).is_valid_path)
        self.assertFalse(prepared_route(lines[10]).is_valid_path)


class PreparedRouteDatabaseTests(TestCase):
    def test_estimates_stay_within_their_stated_error(self):
        source = random.Random(12)
        lines = {
            index: random_line(source, start, 30, step)
            for index, (start, step) in enumerate((
                ((123.9, 10.3), 0.002),
                ((123.9, 10.3), 0.05),
                ((123.9, 10.3), 2.0),
                ((-70.0, -52.0), 0.01),
                ((20.0, 75.0), 0.3),
            ))
        }
        for variant_id, line in lines.items():
            route = prepared_route(line)
            rides = [
                (variant_id, *sorted((source.random(), source.random())))
                for _ in range(100)
            ]
            measured = measure_journey_rides(
                route_geometries=lines, rides=rides, minimum_ride_distance_meters=0.001,
            )
            self.assertGreater(len(measured), 95)
            for (_, boarding, alighting), (_, meters) in measured.items():
                estimate = route.meters_at(alighting) - route.meters_at(boarding)
                self.assertLessEqual(abs(estimate - meters), route.tolerance_meters)
        # City routes need an error small enough to rule out other rides.
        self.assertLess(prepared_route(lines[0]).tolerance_meters, 0.02)

    def test_skipped_routes_have_no_nearby_position(self):
        source = random.Random(4)
        lines = {index: random_line(source, (123.88, 10.31), 25, 0.004) for index in range(20)}
        skipped = 0
        for _ in range(15):
            place = Point(source.uniform(123.87, 123.95), source.uniform(10.28, 10.34), srid=4326)
            positions = CoordinateRouteMatchingService.find_endpoint_positions(
                origin=place,
                destination=place,
                route_geometries=lines,
                maximum_access_distance_meters=500,
                maximum_egress_distance_meters=500,
            )
            near = {position.variant_id for position in positions}
            possible = {
                variant_id
                for variant_id, line in lines.items()
                if prepared_route(line).may_pass_within(*place.coords, 500)
            }
            self.assertLessEqual(near, possible)
            skipped += len(lines) - len(possible)
        self.assertGreater(skipped, 0)
