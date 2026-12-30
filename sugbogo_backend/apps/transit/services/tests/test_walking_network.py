import math
import tempfile
from pathlib import Path

from django.contrib.gis.geos import LineString
from django.test import SimpleTestCase

from apps.shared.services.google_polyline import encode_polyline
from apps.transit.services.place_name_service import planar_offset
from apps.transit.services.walkable_spot_service import RouteLine, WalkableSpots
from apps.transit.services.walking_network_generation_service import build_network
from apps.transit.services.walking_network_service import WalkingNetwork, walking_network


def way(identity, *points, **tags):
    """Describe an OpenStreetMap way whose nodes are shared by equal coordinates."""
    return {
        "type": "way",
        "id": identity,
        "nodes": [hash(point) for point in points],
        "geometry": [{"lon": longitude, "lat": latitude} for longitude, latitude in points],
        "tags": {"highway": "residential", **tags},
    }


def meters(*points):
    return sum(math.hypot(*planar_offset(*b, *a)) for a, b in zip(points, points[1:]))


# A long street, with a side street that reaches it 440 m west of a house just south of it.
WEST, CORNER, EAST = (123.880, 10.318), (123.892, 10.318), (123.900, 10.318)
BEND, HOUSE = (123.892, 10.316), (123.896, 10.316)
STREETS = [way(1, WEST, CORNER, EAST), way(2, CORNER, BEND, HOUSE)]


class WalkingNetworkTests(SimpleTestCase):
    def path(self, elements, start, end, limit=3000):
        reach = build_network(elements).reach(*start, limit)
        return reach.path_to(*end)

    def test_follows_streets_in_walking_order(self):
        path = self.path(STREETS, HOUSE, (123.896, 10.318))
        self.assertEqual(path.points, [HOUSE, BEND, CORNER, (123.896, 10.318)])
        self.assertAlmostEqual(path.meters, meters(*path.points), delta=0.1)
        back = self.path(STREETS, (123.896, 10.318), HOUSE)
        self.assertEqual(back.points, path.points[::-1])

    def test_walks_along_a_single_street(self):
        for start, end in (((123.893, 10.318), (123.895, 10.318)), ((123.895, 10.318), (123.893, 10.318))):
            path = self.path(STREETS, start, end)
            self.assertEqual(path.points, [start, end])

    def test_uses_a_public_shortcut_but_not_a_private_or_gated_one(self):
        alley = (123.896, 10.318)
        middle = (123.896, 10.317)
        streets = [way(1, WEST, CORNER, alley, EAST), STREETS[1]]
        gate = {"type": "node", "id": hash(middle), "tags": {"barrier": "gate", "access": "private"}}
        open_gate = {**gate, "tags": {"barrier": "gate"}}
        for elements, is_short in (
            ([way(3, HOUSE, middle, alley, highway="footway")], True),
            ([way(3, HOUSE, middle, alley, highway="footway"), open_gate], True),
            ([way(3, HOUSE, middle, alley, highway="footway"), gate], False),
            ([way(3, HOUSE, middle, alley, access="private")], False),
            ([way(3, HOUSE, middle, alley, access="private", foot="yes")], True),
            ([way(3, HOUSE, middle, alley, foot="no")], False),
            ([way(3, HOUSE, middle, alley, highway="service", service="driveway")], False),
        ):
            with self.subTest(elements=elements):
                path = self.path([*streets, *elements], HOUSE, alley)
                self.assertEqual(path.meters < 230, is_short)

    def test_measures_the_part_on_footpaths_away_from_streets(self):
        # The footpath continues the side street, where nothing else meets it.
        middle, end = (123.896, 10.317), (123.896, 10.3175)
        for tags, expected in (
            ({"highway": "footway"}, meters(HOUSE, middle)),
            ({"highway": "steps"}, meters(HOUSE, middle)),
            ({"highway": "footway", "footway": "sidewalk"}, 0),
            ({"highway": "residential"}, 0),
        ):
            elements = [*STREETS, way(3, HOUSE, middle, **tags), way(4, middle, end)]
            for start, finish in ((BEND, end), (end, BEND)):
                with self.subTest(tags=tags, start=start):
                    path = self.path(elements, start, finish)
                    self.assertAlmostEqual(path.footpath_meters, expected, delta=0.1)
                    self.assertAlmostEqual(path.meters, meters(BEND, HOUSE, middle, end), delta=0.1)
        # Walks that start, end or stay on the footpath count only the part that they use.
        elements = [*STREETS, way(3, HOUSE, middle, highway="path")]
        for start, finish in (((123.896, 10.3165), BEND), (BEND, (123.896, 10.3165)), (HOUSE, (123.896, 10.3165))):
            with self.subTest(start=start, finish=finish):
                path = self.path(elements, start, finish)
                self.assertAlmostEqual(path.footpath_meters, meters(HOUSE, (123.896, 10.3165)), delta=0.1)

    def test_reports_places_off_the_network_and_beyond_the_limit(self):
        network = build_network(STREETS)
        self.assertIsNone(network.reach(123.896, 10.330, 1000))
        reach = network.reach(*HOUSE, 500)
        self.assertIsNone(reach.meters_to(123.896, 10.330))
        self.assertEqual(reach.meters_to(*EAST), math.inf)
        self.assertIsNone(reach.path_to(*EAST))
        self.assertAlmostEqual(reach.meters_to(*BEND), meters(HOUSE, BEND), delta=0.1)

    def test_ignores_isolated_pieces(self):
        island = way(9, (123.8960, 10.3161), (123.8965, 10.3161))
        path = self.path([*STREETS, island], HOUSE, BEND)
        self.assertEqual(path.points, [HOUSE, BEND])
        self.assertIsNone(build_network([island]))

    def test_equal_walks_and_loops_do_not_break_the_search(self):
        square = [(123.880, 10.310), (123.885, 10.310), (123.885, 10.315), (123.880, 10.315)]
        network = build_network([way(1, *square, square[0]), way(2, square[0], (123.875, 10.310))])
        reach = network.reach(123.875, 10.310, 5000)
        self.assertAlmostEqual(
            reach.meters_to(*square[2]), meters((123.875, 10.310), square[0], square[1], square[2]), delta=5,
        )
        self.assertEqual(reach.path_to(*square[1]).points[-1], square[1])

    def test_saved_file_gives_the_same_paths(self):
        network = build_network(STREETS)
        with tempfile.TemporaryDirectory() as folder:
            files = [Path(folder) / name for name in ("one", "two")]
            for file in files:
                network.save(file, {"attribution": "test"})
            self.assertEqual(files[0].read_bytes(), files[1].read_bytes())
            loaded = WalkingNetwork.load(files[0])
        self.assertEqual(loaded.reach(*HOUSE, 3000).path_to(*EAST), network.reach(*HOUSE, 3000).path_to(*EAST))

    def test_bundled_network_covers_metro_cebu(self):
        for name, start, end in (
            ("Cebu City", (123.8933, 10.31708), (123.8968, 10.31791)),
            ("Mandaue", (123.9420, 10.3230), (123.9450, 10.3260)),
            ("Lapu-Lapu", (123.9500, 10.3100), (123.9530, 10.3120)),
        ):
            with self.subTest(name=name):
                path = walking_network().reach(*start, 3000).path_to(*end)
                self.assertGreater(path.meters, 0.9 * meters(start, end))

    def test_encodes_the_documented_polyline(self):
        self.assertEqual(
            encode_polyline([(-120.2, 38.5), (-120.95, 40.7), (-126.453, 43.252)]),
            "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
        )


class WalkableSpotTests(SimpleTestCase):
    # The jeepney runs west along the long street.
    ROUTE = LineString(EAST, WEST, srid=4326)

    def best(self, elements=STREETS, route=ROUTE, *, spot, other, minimum=375, radius=500):
        reach = build_network(elements).reach(*HOUSE, 3000)
        return WalkableSpots(reach, *HOUSE, radius).best_fraction(
            1, RouteLine(route), spot=spot, other=other, minimum_ride_meters=minimum,
        )

    def test_boards_where_the_walk_first_reaches_the_route(self):
        # The closest point in a straight line is 0.2, but the walk passes the corner first.
        self.assertAlmostEqual(self.best(spot=0.2, other=0.9), 0.4, delta=0.003)
        # The same corner is better when the jeepney runs the other way.
        east = LineString(WEST, EAST, srid=4326)
        self.assertAlmostEqual(self.best(route=east, spot=0.8, other=1.0, minimum=200), 0.6, delta=0.003)

    def test_gets_off_where_the_walk_leaves_the_route(self):
        east = LineString(WEST, EAST, srid=4326)
        self.assertAlmostEqual(self.best(route=east, spot=0.8, other=0.0), 0.6, delta=0.003)

    def test_keeps_a_spot_that_is_already_best(self):
        shortcut = way(3, HOUSE, (123.896, 10.318), highway="footway")
        streets = [way(1, WEST, CORNER, (123.896, 10.318), EAST), STREETS[1], shortcut]
        self.assertIsNone(self.best(streets, spot=0.2, other=0.9))

    def test_leaves_enough_of_the_ride_and_stays_near_the_trip_end(self):
        # Only 19 m can move before the ride would be shorter than 375 m.
        self.assertAlmostEqual(self.best(spot=0.2, other=0.38), 0.208, delta=0.003)
        self.assertIsNone(self.best(spot=0.2, other=0.9, radius=100))
