"""Look up bundled street corners and landmarks near a point on a route."""

import json
import math
from collections import defaultdict
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from django.contrib.gis.geos import Point

PLACE_NAMES_PATH = Path(__file__).resolve().parents[1] / "data" / "metro_cebu_place_names.json"
CORNER_RADIUS_METERS = 30.0
LANDMARK_RADIUS_METERS = 75.0
# A landmark that only adds to a corner may be farther than one that names the spot.
CORNER_LANDMARK_RADIUS_METERS = 150.0
_CELL_DEGREES = 0.002
_METERS_PER_DEGREE = 111_320.0


@dataclass(frozen=True)
class Place:
    """A street corner or landmark that a passenger can recognize."""

    longitude: float
    latitude: float
    name: str


@dataclass(frozen=True)
class RideLandmarkPlace:
    """The edges of a building that passengers can look for. Rank 1 is the easiest to recognize."""

    west: float
    south: float
    east: float
    north: float
    name: str
    rank: int

    @property
    def longitude(self) -> float:
        """Return the middle of the building."""
        return (self.west + self.east) / 2

    @property
    def latitude(self) -> float:
        """Return the middle of the building."""
        return (self.south + self.north) / 2


@dataclass(frozen=True)
class SpotName:
    """How to describe a suggested spot."""

    corner: str | None
    landmark: str | None
    landmark_point: Point | None = None


def planar_offset(longitude, latitude, origin_longitude, origin_latitude):
    """Return east and north meters, which is accurate at walking distances."""
    return (
        (longitude - origin_longitude) * _METERS_PER_DEGREE * math.cos(math.radians(origin_latitude)),
        (latitude - origin_latitude) * _METERS_PER_DEGREE,
    )


class PlaceIndex:
    """Find places through a small grid instead of scanning the whole city."""

    def __init__(self, places=()):
        self._cells = defaultdict(list)
        for place in places:
            self._cells[self._cell(place.longitude, place.latitude)].append(place)

    @staticmethod
    def _cell(longitude, latitude):
        return math.floor(longitude / _CELL_DEGREES), math.floor(latitude / _CELL_DEGREES)

    def near(self, longitude, latitude, radius_meters):
        """Return places within the radius, nearest first."""
        column, row = self._cell(longitude, latitude)
        # Stay correct for any radius and near the edge of a cell.
        reach = math.ceil(radius_meters / (_CELL_DEGREES * _METERS_PER_DEGREE * 0.9))
        found = []
        for x in range(column - reach, column + reach + 1):
            for y in range(row - reach, row + reach + 1):
                for place in self._cells.get((x, y), ()):
                    distance = math.hypot(*planar_offset(
                        place.longitude, place.latitude, longitude, latitude,
                    ))
                    if distance <= radius_meters:
                        found.append((distance, place.name, place))
        return [place for _, _, place in sorted(found, key=lambda item: item[:2])]


@lru_cache(maxsize=1)
def place_indexes():
    """Load the bundled corners and landmarks once per process."""
    data = json.loads(PLACE_NAMES_PATH.read_text(encoding="utf-8"))
    return (
        PlaceIndex(Place(*row) for row in data["corners"]),
        PlaceIndex(Place(*row) for row in data["landmarks"]),
    )


@lru_cache(maxsize=1)
def ride_landmark_places():
    """Load the bundled buildings for rides once per process."""
    data = json.loads(PLACE_NAMES_PATH.read_text(encoding="utf-8"))
    return tuple(RideLandmarkPlace(*row) for row in data["ride_landmarks"])


def describe_spot(point):
    """Name a suggested spot, or return None when nothing recognizable is close enough."""
    corners, landmarks = place_indexes()
    corner = next(iter(corners.near(point.x, point.y, CORNER_RADIUS_METERS)), None)
    radius = CORNER_LANDMARK_RADIUS_METERS if corner else LANDMARK_RADIUS_METERS
    landmark = next(iter(landmarks.near(point.x, point.y, radius)), None)
    if corner is None and landmark is None:
        return None
    return SpotName(
        corner=corner.name if corner else None,
        landmark=landmark.name if landmark else None,
        landmark_point=Point(landmark.longitude, landmark.latitude, srid=4326) if landmark else None,
    )
