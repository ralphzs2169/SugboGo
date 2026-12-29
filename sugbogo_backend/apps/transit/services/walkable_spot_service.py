"""Choose where to board and get off by the real walk to each place along a route."""

import math
from bisect import bisect_right
from itertools import accumulate, pairwise

from django.contrib.gis.geos import LineString

from apps.transit.constants import RIDE_METERS_PER_MINUTE, WALKING_METERS_PER_MINUTE
from apps.transit.services.place_name_service import planar_offset
from apps.transit.services.walking_network_service import WalkingReach

SAMPLE_METERS = 25.0
FINE_SAMPLE_METERS = 5.0
# Smaller gains are within the accuracy of the map data.
MINIMUM_SAVED_MINUTES = 0.1


class RouteLine:
    """Convert between fractions of a route and meters along it."""

    def __init__(self, geometry: LineString):
        self.coordinates = geometry.coords
        # Route fractions follow planar degree length, as PostGIS measures them.
        self._degrees = list(accumulate(
            (math.dist(*pair) for pair in pairwise(self.coordinates)), initial=0.0,
        ))
        self._meters = list(accumulate(
            (math.hypot(*planar_offset(*end, *start)) for start, end in pairwise(self.coordinates)),
            initial=0.0,
        ))

    @staticmethod
    def _convert(value, source, target):
        """Interpolate a cumulative length measured in another unit."""
        index = min(max(bisect_right(source, value) - 1, 0), len(source) - 2)
        length = source[index + 1] - source[index]
        share = min(1.0, max(0.0, (value - source[index]) / length)) if length else 0.0
        return index, share, target[index] + share * (target[index + 1] - target[index])

    def along(self, fraction):
        """Return the meters traveled at a route fraction."""
        return self._convert(fraction * self._degrees[-1], self._degrees, self._meters)[2]

    def at(self, along):
        """Return the route fraction and coordinates after the given meters."""
        index, share, degrees = self._convert(along, self._meters, self._degrees)
        start, end = self.coordinates[index], self.coordinates[index + 1]
        return (
            degrees / self._degrees[-1],
            start[0] + share * (end[0] - start[0]),
            start[1] + share * (end[1] - start[1]),
        )

    def samples_near(self, longitude, latitude, radius_meters):
        """Yield meters along the route for regular positions within a straight-line radius."""
        for index, (start, end) in enumerate(pairwise(self.coordinates)):
            first = planar_offset(*start, longitude, latitude)
            last = planar_offset(*end, longitude, latitude)
            if any(
                min(pair) > radius_meters or max(pair) < -radius_meters
                for pair in zip(first, last, strict=True)
            ):
                continue
            length = self._meters[index + 1] - self._meters[index]
            for step in range(math.ceil(length / SAMPLE_METERS)):
                share = step * SAMPLE_METERS / length
                if math.hypot(*(a + share * (b - a) for a, b in zip(first, last, strict=True))) <= radius_meters:
                    yield self._meters[index] + step * SAMPLE_METERS


class WalkableSpots:
    """Compare the places along each route that are close to one end of the trip."""

    def __init__(self, reach: WalkingReach, longitude, latitude, radius_meters):
        self._reach = reach
        self._center = (longitude, latitude)
        self._radius_meters = radius_meters
        self._options = {}

    def _walk(self, line, along):
        _, longitude, latitude = line.at(along)
        if math.hypot(*planar_offset(longitude, latitude, *self._center)) > self._radius_meters:
            return math.inf
        meters = self._reach.meters_to(longitude, latitude)
        return math.inf if meters is None else meters

    def best_fraction(self, key, line, *, spot, other, minimum_ride_meters):
        """Return the fraction with the shortest walk and ride, or None to keep the current spot.

        `spot` and `other` are the fractions of the end that can move and of the end that stays.
        """
        spot, other = line.along(spot), line.along(other)
        direction = 1 if other > spot else -1

        def minutes(along, walk):
            ride = (other - along) * direction
            if ride < minimum_ride_meters:
                return math.inf
            return walk / WALKING_METERS_PER_MINUTE + ride / RIDE_METERS_PER_MINUTE

        if key not in self._options:
            self._options[key] = [
                (along, walk)
                for along in line.samples_near(*self._center, self._radius_meters)
                if (walk := self._walk(line, along)) < math.inf
            ]
        choices = [(minutes(*option), option[0]) for option in self._options[key]]
        if not choices or (best := min(choices))[0] == math.inf:
            return None
        steps = int(SAMPLE_METERS / FINE_SAMPLE_METERS)
        best = min(best, *(
            (minutes(along, self._walk(line, along)), along)
            for step in range(-steps + 1, steps)
            if step and (along := best[1] + step * FINE_SAMPLE_METERS) >= 0
        ))
        if best[0] > minutes(spot, self._walk(line, spot)) - MINIMUM_SAVED_MINUTES:
            return None
        return line.at(best[1])[0]
