"""Check which places a ride shows, without a database."""

from unittest.mock import patch

from django.test import SimpleTestCase

from apps.transit.services import ride_landmark_service
from apps.transit.services.place_name_service import RideLandmarkPlace, ride_landmark_places
from apps.transit.services.ride_landmark_service import choose_ride_landmarks

# One kilometer east at the latitude of these routes.
KILOMETER = 1000 / (111_320 * 0.98384)
START = (123.900, 10.320)


def at(kilometers, north_meters=0.0):
    """Return a point this far along an eastbound route."""
    return START[0] + kilometers * KILOMETER, START[1] + north_meters / 111_320


def place(name, kilometers, *, rank=1, north_meters=30.0):
    """Build a small building whose nearest edge is this far from the route."""
    west, south = at(kilometers - 0.01, north_meters)
    east, north = at(kilometers + 0.01, north_meters + 20)
    return RideLandmarkPlace(west, south, east, north, name, rank)


class RideLandmarkTests(SimpleTestCase):
    """Use a straight six-kilometer ride, where nothing depends on real Cebu places."""

    line = [at(0), at(6)]

    def _choose(self, *places, line=None, **options):
        with patch.object(ride_landmark_service, "ride_landmark_places", return_value=places):
            return choose_ride_landmarks(line or self.line, **options)

    def _names(self, landmarks):
        return [landmark.name for landmark in landmarks.passing]

    def test_places_are_spread_along_the_ride_in_travel_order(self):
        landmarks = self._choose(
            place("Ready Mall", 5.5),
            place("Late Hospital", 4.5),
            place("Middle Market", 2.8),
            place("Early Mall", 1.0),
            place("Early School", 1.1, rank=3),
        )
        self.assertEqual(self._names(landmarks), ["Early Mall", "Middle Market", "Late Hospital"])
        self.assertEqual(landmarks.get_ready.name, "Ready Mall")
        self.assertAlmostEqual(landmarks.get_ready.meters_before_stop, 500, delta=10)
        self.assertAlmostEqual(landmarks.passing[0].meters_before_stop, 5000, delta=10)

    def test_a_better_known_place_comes_before_a_better_position(self):
        landmarks = self._choose(place("Parish Church", 5.5, rank=2), place("Mall", 5.3))
        self.assertEqual(landmarks.get_ready.name, "Mall")

    def test_places_out_of_sight_or_too_near_the_ends_are_left_out(self):
        landmarks = self._choose(
            place("Far Mall", 3.0, north_meters=60),
            place("Boarding Mall", 0.1),
            place("Stop Mall", 5.9),
            place("Too Early Mall", 5.1),
        )
        self.assertEqual(self._names(landmarks), ["Too Early Mall"])
        self.assertIsNone(landmarks.get_ready)

    def test_a_short_ride_only_says_when_to_get_ready(self):
        landmarks = self._choose(
            place("Mall", 0.8), place("Ready Mall", 1.3), line=[at(0), at(1.8)],
        )
        self.assertEqual(landmarks.passing, ())
        self.assertEqual(landmarks.get_ready.name, "Ready Mall")

    def test_a_place_passed_twice_never_signals_the_stop(self):
        # The route turns back on the next street and passes the mall again.
        loop = [at(0), at(4), at(4, 60), at(1, 60)]
        mall = place("Loop Mall", 1.5, north_meters=20)
        landmarks = self._choose(mall, line=loop)
        self.assertIsNone(landmarks.get_ready)
        self.assertEqual(self._names(landmarks), ["Loop Mall"])
        self.assertAlmostEqual(landmarks.passing[0].meters_before_stop, 5560, delta=20)

    def test_names_that_describe_the_stops_are_not_repeated(self):
        places = [place("SM City", 5.5), place("Metro Mall", 5.4, rank=2), place("Metro Mall", 3, rank=2)]
        landmarks = self._choose(*places, excluded_names={"SM CITY"})
        self.assertEqual(landmarks.get_ready.name, "Metro Mall")
        self.assertEqual(landmarks.passing, ())

    def test_interchangeable_routes_must_pass_the_same_places(self):
        detour = [at(0), at(2), at(2, 400), at(4, 400), at(4), at(6)]
        places = [place("Detoured Mall", 3.0), place("Shared School", 1.0, rank=3)]
        self.assertEqual(self._names(self._choose(*places)), ["Shared School", "Detoured Mall"])
        self.assertEqual(self._names(self._choose(*places, other_routes=[detour])), ["Shared School"])

    def test_a_long_building_counts_from_its_middle(self):
        west, south = at(4.8, 20)
        east, north = at(5.8, 300)
        campus = RideLandmarkPlace(west, south, east, north, "Campus", 1)
        self.assertAlmostEqual(self._choose(campus).get_ready.meters_before_stop, 700, delta=10)

    def test_no_places_or_a_tiny_ride_gives_nothing(self):
        self.assertEqual(self._choose().passing, ())
        landmarks = self._choose(place("Mall", 0), line=[at(0), at(0), at(0.1)])
        self.assertEqual((landmarks.passing, landmarks.get_ready), ((), None))

    def test_bundled_places_are_usable(self):
        places = ride_landmark_places()
        self.assertGreater(len(places), 200)
        for item in places:
            self.assertTrue(item.name.strip())
            self.assertIn(item.rank, (1, 2, 3))
            self.assertTrue(item.west < item.east and item.south < item.north, item.name)
