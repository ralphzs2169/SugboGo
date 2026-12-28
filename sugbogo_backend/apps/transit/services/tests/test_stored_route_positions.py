"""Check that faster graph positions and route checks match the geometry library exactly."""

import random
from dataclasses import replace

from django.contrib.gis.geos import LineString, Point
from django.test import SimpleTestCase

from apps.transit.services.coordinate_journey_service import _RouteChecks
from apps.transit.services.coordinate_route_matching_service import RoutePosition
from apps.transit.services.development_connection_graph_index import _position
from apps.transit.services.stored_route_position_service import StoredRoutePosition, line_coordinates


class StoredRoutePositionTests(SimpleTestCase):
    def setUp(self):
        self.stored = StoredRoutePosition.from_coordinates(123.9012345678901, 10.3, 0.25)
        self.ordinary = RoutePosition(Point(123.9012345678901, 10.3, srid=4326), 0.25)

    def test_matches_an_ordinary_position_in_both_directions(self):
        self.assertEqual(self.stored, self.ordinary)
        self.assertEqual(self.ordinary, self.stored)
        self.assertEqual(hash(self.stored), hash(self.ordinary))
        self.assertNotEqual(self.stored, replace(self.ordinary, fraction=0.5))
        self.assertNotEqual(self.stored, "position")

    def test_creates_its_point_once_and_only_when_used(self):
        self.assertNotIn("point", vars(self.stored))
        self.assertIs(self.stored.point, self.stored.point)
        self.assertEqual(self.stored.point.srid, 4326)

    def test_replacement_does_not_keep_old_coordinates(self):
        moved = replace(self.stored, point=Point(0, 0, srid=4326))
        self.assertEqual(moved.point.coords, (0, 0))
        self.assertIsNone(moved.coordinates)

    def test_graph_text_keeps_exact_numbers_and_rejects_bad_points(self):
        point = Point(123.90123456789012, 10.300000000000001, srid=4326)
        position = _position(point.ewkt, 0.5)
        self.assertIsInstance(position, StoredRoutePosition)
        self.assertEqual(position.coordinates, point.coords)
        for text in (
            "SRID=4326;POINT EMPTY",
            "SRID=4326;POINT (181 10)",
            "SRID=4326;POINT (nan 10)",
            "SRID=3857;POINT (1 1)",
            "SRID=4326;POINT Z (1 1 1)",
            "SRID=4326;LINESTRING (1 1, 2 2)",
            "POINT (1 1)",
            "unreadable",
        ):
            with self.subTest(text=text), self.assertRaises(ValueError):
                _position(text, 0.5)


class RouteCheckTests(SimpleTestCase):
    def setUp(self):
        source = random.Random(5)
        self.route = LineString(
            [(123.9 + source.random() / 50, 10.3 + source.random() / 50) for _ in range(200)],
            srid=4326,
        )
        self.checks = _RouteChecks({1: self.route})

    def test_route_positions_match_geos_interpolation(self):
        for step in range(501):
            fraction = step / 500
            point = self.route.interpolate_normalized(fraction)
            stored = StoredRoutePosition.from_coordinates(point.x, point.y, fraction)
            ordinary = RoutePosition(Point(point.x, point.y, srid=4326), fraction)
            self.assertTrue(self.checks.matches(stored, 1), fraction)
            self.assertTrue(self.checks.matches(ordinary, 1), fraction)

    def test_wrong_or_unusable_positions_are_rejected(self):
        point = self.route.interpolate_normalized(0.5)
        for position in (
            StoredRoutePosition.from_coordinates(point.x + 1e-7, point.y, 0.5),
            StoredRoutePosition.from_coordinates(point.x, point.y, 0.51),
            StoredRoutePosition.from_coordinates(point.x, point.y, 1.5),
            StoredRoutePosition.from_coordinates(float("nan"), point.y, 0.5),
            RoutePosition(Point(point.x, point.y, srid=3857), 0.5),
            RoutePosition(Point(point.x, point.y, 1, srid=4326), 0.5),
            RoutePosition(Point(srid=4326), 0.5),
            RoutePosition(None, 0.5),
        ):
            with self.subTest(position=vars(position)):
                self.assertFalse(self.checks.matches(position, 1))

    def test_line_reading_keeps_exact_values_and_dimensions(self):
        self.assertEqual(line_coordinates(self.route), self.route.coords)
        elevated = LineString((1, 2, 3), (4, 5, 6), srid=4326)
        self.assertEqual(line_coordinates(elevated), elevated.coords)
        self.assertEqual(line_coordinates(LineString(srid=4326)), ())
