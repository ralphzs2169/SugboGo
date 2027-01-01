"""Choose the places that tell passengers how far their jeepney has come and when to get ready."""

import math
from collections import defaultdict
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from itertools import pairwise

from django.contrib.gis.geos import Point

from apps.transit.services.place_name_service import (
    RideLandmarkPlace,
    planar_offset,
    ride_landmark_places,
)

MAXIMUM_PASSING_LANDMARKS = 3
# A passenger on a shorter ride has little time to look for more than one place.
MINIMUM_RIDE_FOR_PASSING_METERS = 2_000.0
# The edge of a building this close to the route is easy to see from a jeepney.
VISIBLE_METERS = 40.0
# The passenger is still settling in during the first part of a ride.
START_METERS = 300.0
# One to three minutes before the stop in usual traffic.
READY_NEAREST_METERS = 250.0
READY_PREFERRED_METERS = 500.0
READY_FARTHEST_METERS = 800.0
LANDMARK_SPACING_METERS = 500.0
# A longer break between views of a building means that the route leaves and returns to it.
SAME_PASS_GAP_METERS = 200.0
_SAMPLE_METERS = 15.0
_CELL_METERS = 100.0


@dataclass(frozen=True)
class RideLandmark:
    """A place beside the ride and how far before the drop-off the jeepney passes it."""

    name: str
    point: Point
    meters_before_stop: float


@dataclass(frozen=True)
class RideLandmarks:
    """The places to look for during one ride, in travel order."""

    passing: tuple[RideLandmark, ...] = ()
    get_ready: RideLandmark | None = None


@dataclass(frozen=True)
class _Pass:
    """Where a ride passes a place, in meters from boarding."""

    place: RideLandmarkPlace
    at: float
    is_repeated: bool


class _Line:
    """A ride as evenly spaced points, which makes distances to many buildings simple."""

    def __init__(self, coordinates):
        self._origin = coordinates[0]
        vertices = [planar_offset(*coordinate[:2], *self._origin[:2]) for coordinate in coordinates]
        self.samples = [(0.0, *vertices[0])]
        self.length = 0.0
        for start, end in pairwise(vertices):
            meters = math.dist(start, end)
            steps = math.ceil(meters / _SAMPLE_METERS)
            self.samples += [
                (
                    self.length + meters * step / steps,
                    start[0] + (end[0] - start[0]) * step / steps,
                    start[1] + (end[1] - start[1]) * step / steps,
                )
                for step in range(1, steps + 1)
            ]
            self.length += meters
        # A small grid avoids measuring every sample against every building in the city.
        self._cells = defaultdict(list)
        for sample in self.samples:
            self._cells[self._cell(*sample[1:])].append(sample)

    @staticmethod
    def _cell(x, y):
        return math.floor(x / _CELL_METERS), math.floor(y / _CELL_METERS)

    def _samples_beside(self, place):
        """Return the samples from which the building is easy to see, in travel order."""
        west, south = planar_offset(place.west, place.south, *self._origin[:2])
        east, north = planar_offset(place.east, place.north, *self._origin[:2])
        left, bottom = self._cell(west - VISIBLE_METERS, south - VISIBLE_METERS)
        right, top = self._cell(east + VISIBLE_METERS, north + VISIBLE_METERS)
        return sorted(
            (at, x, y)
            for column in range(left, right + 1)
            for row in range(bottom, top + 1)
            for at, x, y in self._cells.get((column, row), ())
            if math.hypot(max(west - x, 0.0, x - east), max(south - y, 0.0, y - north)) <= VISIBLE_METERS
        )

    def passes(self, place):
        """Report whether the ride goes beside a place."""
        return bool(self._samples_beside(place))

    def find(self, place):
        """Return where the ride is closest to the middle of a place, or None when it stays away."""
        beside = self._samples_beside(place)
        if not beside:
            return None
        middle = planar_offset(place.longitude, place.latitude, *self._origin[:2])
        # Keep to the first pass when a route returns to the same place.
        end = next(
            (
                index
                for index, (before, after) in enumerate(pairwise(beside), start=1)
                if after[0] - before[0] > SAME_PASS_GAP_METERS
            ),
            len(beside),
        )
        first = beside[:end]
        at, _, _ = min(first, key=lambda sample: math.dist(sample[1:], middle))
        return _Pass(place, at, is_repeated=len(first) < len(beside))


def _choose_get_ready(passes, length):
    """Choose the best-known place shortly before the drop-off."""
    candidates = [
        item
        for item in passes
        if (
            READY_NEAREST_METERS <= length - item.at <= READY_FARTHEST_METERS
            and item.at >= START_METERS
            and not item.is_repeated
        )
    ]
    return min(
        candidates,
        key=lambda item: (
            item.place.rank,
            abs(length - item.at - READY_PREFERRED_METERS),
            item.place.name,
        ),
        default=None,
    )


def _choose_passing(passes, length, get_ready):
    """Choose the best-known place in each part of the ride, so that they are spread along it."""
    if length < MINIMUM_RIDE_FOR_PASSING_METERS:
        return []
    end = (get_ready.at if get_ready else length) - LANDMARK_SPACING_METERS
    parts = min(MAXIMUM_PASSING_LANDMARKS, math.ceil((end - START_METERS) / LANDMARK_SPACING_METERS))
    if parts < 1:
        return []
    size = (end - START_METERS) / parts
    chosen = []
    for part in range(parts):
        start = START_METERS + size * part
        names = {item.place.name for item in (*chosen, *([get_ready] if get_ready else []))}
        candidates = [
            item
            for item in passes
            if (
                start <= item.at <= start + size
                and item.place.name not in names
                and (not chosen or item.at - chosen[-1].at >= LANDMARK_SPACING_METERS)
            )
        ]
        if candidates:
            middle = start + size / 2
            chosen.append(min(
                candidates,
                key=lambda item: (item.place.rank, abs(item.at - middle), item.place.name),
            ))
    return chosen


def choose_ride_landmarks(
    ride_coordinates: Sequence[Sequence[float]],
    *,
    other_routes: Collection[Sequence[Sequence[float]]] = (),
    excluded_names: Collection[str] = (),
) -> RideLandmarks:
    """Choose what to look for during a ride.

    A place must also be beside every other route that the passenger may take for this ride. Exclude
    the names that already describe the trip's spots, so that one name never means two things.
    """
    line = _Line(ride_coordinates)
    others = [_Line(coordinates) for coordinates in other_routes]
    excluded = {name.casefold() for name in excluded_names}
    passes = [
        found
        for place in ride_landmark_places()
        if (
            place.name.casefold() not in excluded
            and (found := line.find(place))
            and all(other.passes(place) for other in others)
        )
    ]
    get_ready = _choose_get_ready(passes, line.length)

    def describe(item):
        return RideLandmark(
            name=item.place.name,
            point=Point(item.place.longitude, item.place.latitude, srid=4326),
            meters_before_stop=line.length - item.at,
        )

    return RideLandmarks(
        passing=tuple(map(describe, _choose_passing(passes, line.length, get_ready))),
        get_ready=describe(get_ready) if get_ready else None,
    )
