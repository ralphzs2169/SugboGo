"""Check which places a ride shows, without a database."""

from unittest.mock import patch

from django.test import SimpleTestCase

from apps.transit.services import ride_landmark_service
from apps.transit.services.place_name_service import (
    Place,
    PlaceIndex,
    RideLandmarkPlace,
    ride_landmark_places,
)
from apps.transit.services.ride_landmark_service import (
    choose_ride_heading,
    choose_ride_landmarks,
    takes_other_streets,
)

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


class RideHeadingTests(SimpleTestCase):
    """Use a ten-kilometer route and a ride from its first to its fourth kilometer."""

    route = [at(0), at(10)]
    ride = [at(1), at(4)]

    def _choose(self, *places, routes=None, ride=None, end_places=(), **options):
        with (
            patch.object(ride_landmark_service, "ride_landmark_places", return_value=places),
            patch.object(
                ride_landmark_service, "place_indexes", return_value=(PlaceIndex(), PlaceIndex(end_places)),
            ),
        ):
            return choose_ride_heading(ride or self.ride, routes=routes or [self.route], **options)

    def test_the_best_known_place_near_the_end_names_the_direction(self):
        places = [place("Passed Mall", 2), place("Early Mall", 6), place("End School", 9.9, rank=3)]
        self.assertEqual(self._choose(*places), "End School")
        self.assertEqual(self._choose(*places, place("End Mall", 9), place("Last Mall", 9.5)), "Last Mall")

    def test_each_direction_has_its_own_name(self):
        places = [place("West Mall", 0.2), place("East Mall", 9.8)]
        self.assertEqual(self._choose(*places), "East Mall")
        self.assertEqual(
            self._choose(*places, routes=[self.route[::-1]], ride=self.ride[::-1]), "West Mall",
        )

    def test_a_place_before_the_stop_never_names_the_direction(self):
        ride = [at(1), at(9.5)]
        self.assertIsNone(self._choose(place("Passed Mall", 9), ride=ride))
        self.assertEqual(self._choose(place("Stop Mall", 9.49), ride=ride), "Stop Mall")

    def test_a_smaller_place_at_the_end_is_the_last_choice(self):
        chapel = Place(*at(10, 100), "End Chapel")
        self.assertEqual(self._choose(end_places=[chapel]), "End Chapel")
        self.assertEqual(self._choose(place("Farther Mall", 8), end_places=[chapel]), "Farther Mall")
        self.assertIsNone(self._choose(end_places=[Place(*at(10, 400), "Far Chapel")]))

    def test_local_names_describe_the_ends_of_routes(self):
        square = Place(*at(10, 100), "Jy Square Centre")
        school = place("End School", 9.9, rank=3)
        self.assertEqual(self._choose(school, end_places=[square]), "JY Square")
        self.assertEqual(self._choose(school, place("Mall", 9), end_places=[square]), "Mall")
        self.assertEqual(self._choose(place("JY Supermarket", 9.9)), "JY Square")
        self.assertEqual(self._choose(place("Museo Sugbo", 9.9), place("Town Hall", 9, rank=2)), "Town Hall")

    def test_interchangeable_routes_share_one_place(self):
        other = [at(0), at(9), at(9, 2000)]
        routes = [self.route, other]
        main, school = place("Main Mall", 9.9), place("Shared School", 8.8, rank=3)
        self.assertEqual(self._choose(main, school, routes=routes), "Shared School")
        # Routes can separate long before they end, so a shared place may be far from both ends.
        self.assertEqual(self._choose(main, place("Middle Mall", 5), routes=routes), "Middle Mall")
        self.assertIsNone(self._choose(main, place("Passed Mall", 3), routes=routes))

    def test_a_route_that_returns_is_measured_from_the_right_pass(self):
        # The route comes back to the start of the ride, so the mall is behind the passenger.
        loop = [at(0), at(4), at(4, 50), at(0, 50), at(0, 1000)]
        mall = place("Turning Mall", 3.9)
        self.assertIsNone(self._choose(mall, routes=[loop], ride=[at(3, 50), at(1, 50)]))

    def test_the_boarding_landmark_does_not_name_the_direction(self):
        places = [place("Plaza Mall", 9.9), place("School", 9.5, rank=3)]
        self.assertEqual(self._choose(*places, excluded_names={"PLAZA MALL"}), "School")


class OtherStreetsTests(SimpleTestCase):
    """Use a two-kilometer ride in the middle of a longer route."""

    ride = [at(1), at(3)]

    def test_a_route_on_another_street_is_reported(self):
        detour = [at(0), at(1.5), at(1.5, 120), at(2.5, 120), at(2.5), at(5)]
        self.assertTrue(takes_other_streets(self.ride, detour))

    def test_the_same_street_or_a_short_detour_is_not_reported(self):
        for name, route in {
            "same street": [at(0, 20), at(5, 20)],
            "one block": [at(0), at(2), at(2, 80), at(2.1, 80), at(2.1), at(5)],
        }.items():
            with self.subTest(name):
                self.assertFalse(takes_other_streets(self.ride, route))

    def test_streets_outside_the_ride_do_not_matter(self):
        route = [at(0, 2000), at(0.9, 2000), at(0.9), at(3.1), at(3.1, 2000)]
        self.assertFalse(takes_other_streets(self.ride, route))

    def test_a_route_that_does_not_serve_the_ride_is_not_reported(self):
        self.assertFalse(takes_other_streets(self.ride, [at(5), at(0)]))
