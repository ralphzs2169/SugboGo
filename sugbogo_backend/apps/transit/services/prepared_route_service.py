"""Check and measure each route line once, then reuse the result in later searches.

Results are found by the exact contents of a line. An edited route has different contents, so every
server process prepares it again and old results are never used for it.
"""

import math
from bisect import bisect_right
from collections.abc import Mapping
from functools import cached_property, lru_cache
from itertools import accumulate, pairwise

from django.contrib.gis.geos import GEOSGeometry, LineString
from rest_framework.exceptions import ValidationError

from apps.transit.services.coordinate_route_matching_service import valid_route_geometries
from apps.transit.services.place_name_service import planar_offset
from apps.transit.services.stored_route_position_service import line_coordinates
from apps.transit.services.transit_spatial_validation_service import TransitSpatialValidationService

# Metro Cebu has fewer than 100 directions. The least recently used line is dropped first.
MAXIMUM_PREPARED_ROUTES = 256

# WGS84, as PostGIS uses for geography.
_EQUATOR_METERS = 6_378_137.0
_ECCENTRICITY_SQUARED = 0.0066943799901413165
# Below the shortest degree of latitude, which is 110,574 meters at the equator.
_MINIMUM_METERS_PER_DEGREE = 110_000.0
# Covers rounding in the sums below.
_ROUNDING_METERS = 0.01


def _segment_meters(start, end):
    """Measure a short line on the WGS84 surface from its middle latitude."""
    middle = math.radians((start[1] + end[1]) / 2)
    curve = 1 - _ECCENTRICITY_SQUARED * math.sin(middle) ** 2
    across = _EQUATOR_METERS / math.sqrt(curve)
    along = across * (1 - _ECCENTRICITY_SQUARED) / curve
    return math.hypot(
        across * math.cos(middle) * math.radians(end[0] - start[0]),
        along * math.radians(end[1] - start[1]),
    )


class PreparedRoute:
    """Hold plain numbers for one line, so that separate requests can share them safely."""

    def __init__(self, contents: bytes):
        geometry = GEOSGeometry(memoryview(contents))
        self._contents = contents
        self.is_usable = bool(valid_route_geometries({0: geometry}))
        try:
            TransitSpatialValidationService.validate_geometry(geometry)
        except ValidationError:
            self.is_valid_path = False
        else:
            self.is_valid_path = True
        self.coordinates = line_coordinates(geometry)
        # Route fractions follow planar degree length, as GEOS and PostGIS measure WGS84 lines.
        self.lengths = list(accumulate(
            (math.dist(start, end) for start, end in pairwise(self.coordinates)), initial=0.0,
        ))

    @cached_property
    def hexewkb(self) -> str:
        """Return the same text as `geometry.hexewkb`, which the map library writes slowly."""
        return self._contents.hex().upper()

    @cached_property
    def _meters(self):
        return list(accumulate(
            (_segment_meters(start, end) for start, end in pairwise(self.coordinates)), initial=0.0,
        ))

    @cached_property
    def planar_meters(self) -> list[float]:
        """Return the meters from the start to each vertex, measured like walks on the street network."""
        return list(accumulate(
            (math.hypot(*planar_offset(*end, *start)) for start, end in pairwise(self.coordinates)),
            initial=0.0,
        ))

    @cached_property
    def tolerance_meters(self) -> float:
        """Limit how far `ride_meters` can be from the length that PostGIS measures."""
        return _ROUNDING_METERS + sum(
            meters * (math.radians(end[0] - start[0]) ** 2 + math.radians(end[1] - start[1]) ** 2)
            for (start, end), meters in zip(
                pairwise(self.coordinates),
                (after - before for before, after in pairwise(self._meters)),
                strict=True,
            )
        )

    def prepare_measurements(self):
        """Create the values that are otherwise created on first use."""
        for name in ("hexewkb", "planar_meters", "tolerance_meters"):
            getattr(self, name)

    def may_pass_within(self, longitude: float, latitude: float, radius_meters: float) -> bool:
        """Report whether the line can be this close to a point. Only a false answer is certain."""
        north = radius_meters / _MINIMUM_METERS_PER_DEGREE
        farthest = min(90.0, abs(latitude) + north)
        east = north / max(1e-9, math.cos(math.radians(farthest)))
        if abs(longitude) + east > 180:
            # Near the date line, the closest place can have the opposite longitude.
            return True
        return any(
            (start[0] >= longitude - east or end[0] >= longitude - east)
            and (start[0] <= longitude + east or end[0] <= longitude + east)
            and (start[1] >= latitude - north or end[1] >= latitude - north)
            and (start[1] <= latitude + north or end[1] <= latitude + north)
            for start, end in pairwise(self.coordinates)
        )

    def _locate(self, fraction):
        """Return the vertex before a fraction and the coordinates at it."""
        target = fraction * self.lengths[-1]
        index = bisect_right(self.lengths, target)
        if index == len(self.lengths):
            return index - 1, self.coordinates[-1]
        start, end = self.coordinates[index - 1], self.coordinates[index]
        share = (target - self.lengths[index - 1]) / (self.lengths[index] - self.lengths[index - 1])
        return index - 1, (
            start[0] + (end[0] - start[0]) * share,
            start[1] + (end[1] - start[1]) * share,
        )

    def at(self, fraction: float) -> tuple[float, float]:
        """Interpolate along the planar length, as GEOS and PostGIS do for WGS84 lines."""
        return self._locate(fraction)[1]

    def meters_at(self, fraction: float) -> float:
        """Estimate the meters traveled from the start of the line."""
        index, place = self._locate(fraction)
        return self._meters[index] + _segment_meters(self.coordinates[index], place)


@lru_cache(maxsize=MAXIMUM_PREPARED_ROUTES)
def _prepare(contents: bytes) -> PreparedRoute:
    return PreparedRoute(contents)


def prepared_route(geometry: LineString) -> PreparedRoute:
    """Return the saved checks and measurements for these exact line contents."""
    return _prepare(bytes(geometry.ewkb))


def usable_route_geometries(route_geometries: Mapping[int, LineString]) -> dict[int, LineString]:
    """Return the same lines as `valid_route_geometries`, checking each distinct line only once."""
    return {
        variant_id: geometry
        for variant_id, geometry in route_geometries.items()
        if isinstance(geometry, LineString) and prepared_route(geometry).is_usable
    }
