"""Handle stored positions and long route lines as plain numbers to keep searches fast.

This is separate from the matching service because transfer graphs record that file's exact contents.
"""

import struct
from functools import cached_property

from django.contrib.gis.geos import LineString, Point

from apps.transit.services.coordinate_route_matching_service import RoutePosition

_HEADER_BYTES = 9
_LITTLE_ENDIAN = 1


def line_coordinates(line: LineString) -> tuple[tuple[float, ...], ...]:
    """Return the same exact values as `line.coords`, using one binary read for plain 2D lines."""
    if line.hasz:
        return line.coords
    data = bytes(line.wkb)
    count = len(line)
    if data[0] != _LITTLE_ENDIAN or len(data) != _HEADER_BYTES + 16 * count:
        return line.coords
    values = struct.unpack_from(f"<{2 * count}d", data, _HEADER_BYTES)
    return tuple(zip(values[::2], values[1::2], strict=True))


class StoredRoutePosition(RoutePosition):
    """Hold a graph position as plain numbers and create its point only when it is used.

    A search reads thousands of stored positions and keeps only a few.
    """

    coordinates: tuple[float, float] | None = None

    @classmethod
    def from_coordinates(cls, longitude: float, latitude: float, fraction: float):
        """Create a position from checked WGS84 numbers."""
        position = object.__new__(cls)
        # The parent is frozen, so write the values without its attribute guard.
        values = position.__dict__
        values["coordinates"] = (longitude, latitude)
        values["fraction"] = fraction
        return position

    @cached_property
    def point(self) -> Point:
        """Create the point on first use."""
        return Point(*self.coordinates, srid=4326)

    def __eq__(self, other):
        """Match an ordinary position with the same point and fraction."""
        if not isinstance(other, RoutePosition):
            return NotImplemented
        return self.fraction == other.fraction and self.point == other.point

    __hash__ = RoutePosition.__hash__
