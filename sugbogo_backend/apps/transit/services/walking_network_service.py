"""Find walking paths on the bundled network of Metro Cebu streets and footpaths."""

import gzip
import heapq
import json
import math
import sys
from array import array
from bisect import bisect_right
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from threading import Lock

from apps.transit.services.place_name_service import planar_offset

WALKING_NETWORK_PATH = Path(__file__).resolve().parents[1] / "data" / "metro_cebu_walkways.bin.gz"
COORDINATE_SCALE = 1_000_000
CELL_DEGREES = 0.001
# A point farther than this from every mapped way has no reliable path.
MAXIMUM_SNAP_METERS = 100.0
# Most points are beside a street, so look at a few cells first.
_SNAP_SEARCH_METERS = (30.0, MAXIMUM_SNAP_METERS)


@dataclass(frozen=True)
class _Snap:
    """The closest place on the network to a point."""

    edge: int
    segment: int
    # Meters along the edge from its first point.
    along: float
    gap: float
    longitude: float
    latitude: float


@dataclass(frozen=True)
class WalkingPath:
    """A mapped walk, with (longitude, latitude) points in walking order."""

    points: list[tuple[float, float]]
    meters: float
    # The part on footpaths away from streets, which other maps can miss.
    footpath_meters: float = 0.0


class WalkingNetwork:
    """Keep junctions, edges and a segment grid in flat arrays, which load fast and stay small."""

    ARRAYS = {
        "longitudes": "i",
        "latitudes": "i",
        # Points from edge_points[e] up to edge_points[e + 1] belong to edge e.
        "edge_points": "I",
        "edge_nodes": "I",
        "edge_centimeters": "I",
        # 1 for a footpath away from streets, and 0 for everything else.
        "edge_footpaths": "B",
        "node_offsets": "I",
        "node_edges": "I",
        "cell_offsets": "I",
        "cell_segments": "I",
    }

    def __init__(self, *, grid, **arrays):
        self.grid = grid
        for name in self.ARRAYS:
            setattr(self, name, arrays[name])

    def save(self, path, header):
        """Write a header line and the little-endian arrays."""
        arrays = [getattr(self, name) for name in self.ARRAYS]
        header = {**header, "grid": self.grid, "sizes": [len(values) for values in arrays]}
        content = [json.dumps(header, ensure_ascii=False).encode() + b"\n"]
        for values in arrays:
            if sys.byteorder == "big":
                values = array(values.typecode, values)
                values.byteswap()
            content.append(values.tobytes())
        # A fixed time keeps identical data identical in Git.
        path.write_bytes(gzip.compress(b"".join(content), 9, mtime=0))

    @classmethod
    def load(cls, path):
        """Read a file written by `save`."""
        header, content = gzip.decompress(path.read_bytes()).split(b"\n", 1)
        header = json.loads(header)
        arrays = {}
        offset = 0
        for (name, kind), size in zip(cls.ARRAYS.items(), header["sizes"], strict=True):
            values = array(kind)
            length = size * values.itemsize
            values.frombytes(content[offset:offset + length])
            if sys.byteorder == "big":
                values.byteswap()
            arrays[name] = values
            offset += length
        return cls(grid=tuple(header["grid"]), **arrays)

    def point(self, index):
        """Return one stored point in degrees."""
        return self.longitudes[index] / COORDINATE_SCALE, self.latitudes[index] / COORDINATE_SCALE

    def meters(self, edge):
        """Return the length of an edge."""
        return self.edge_centimeters[edge] / 100

    def snap(self, longitude, latitude):
        """Return the closest place on the network, or None when it is too far."""
        for radius_meters in _SNAP_SEARCH_METERS:
            closest = self._closest_segment(longitude, latitude, radius_meters)
            if closest:
                break
        else:
            return None
        gap, index, share = closest
        edge = bisect_right(self.edge_points, index) - 1
        first, second = self.point(index), self.point(index + 1)
        along = share * math.hypot(*planar_offset(*second, *first)) + sum(
            math.hypot(*planar_offset(*self.point(position + 1), *self.point(position)))
            for position in range(self.edge_points[edge], index)
        )
        return _Snap(
            edge=edge,
            segment=index,
            along=min(along, self.meters(edge)),
            gap=gap,
            longitude=first[0] + share * (second[0] - first[0]),
            latitude=first[1] + share * (second[1] - first[1]),
        )

    def _closest_segment(self, longitude, latitude, radius_meters):
        """Return (gap, segment, share of the segment) within a radius, or None."""
        west, south, columns, rows = self.grid
        # Meters for each stored coordinate unit. Plain arithmetic matters here, because a search
        # measures thousands of places.
        east_unit, north_unit = planar_offset(
            1 / COORDINATE_SCALE, latitude + 1 / COORDINATE_SCALE, 0, latitude,
        )
        x, y = longitude * COORDINATE_SCALE, latitude * COORDINATE_SCALE
        margin_x = radius_meters / (east_unit * COORDINATE_SCALE)
        margin_y = radius_meters / (north_unit * COORDINATE_SCALE)
        longitudes, latitudes = self.longitudes, self.latitudes
        best = None
        best_squared = radius_meters * radius_meters
        for row in range(
            max(0, math.floor((latitude - margin_y) / CELL_DEGREES) - south),
            min(rows, math.floor((latitude + margin_y) / CELL_DEGREES) - south + 1),
        ):
            for column in range(
                max(0, math.floor((longitude - margin_x) / CELL_DEGREES) - west),
                min(columns, math.floor((longitude + margin_x) / CELL_DEGREES) - west + 1),
            ):
                cell = row * columns + column
                for index in self.cell_segments[self.cell_offsets[cell]:self.cell_offsets[cell + 1]]:
                    start_east = (longitudes[index] - x) * east_unit
                    start_north = (latitudes[index] - y) * north_unit
                    east = (longitudes[index + 1] - x) * east_unit - start_east
                    north = (latitudes[index + 1] - y) * north_unit - start_north
                    length = east * east + north * north
                    share = -(start_east * east + start_north * north) / length if length else 0.0
                    share = 0.0 if share < 0 else 1.0 if share > 1 else share
                    gap_east, gap_north = start_east + share * east, start_north + share * north
                    squared = gap_east * gap_east + gap_north * gap_north
                    if squared < best_squared:
                        best_squared = squared
                        best = (index, share)
        return (math.sqrt(best_squared), *best) if best else None

    def reach(self, longitude, latitude, maximum_meters):
        """Measure walks from a point to everywhere within the limit, or None off the network."""
        snap = self.snap(longitude, latitude)
        return WalkingReach(self, snap, maximum_meters) if snap else None


class WalkingReach:
    """Every walk from one point. Streets are walkable both ways, so it also serves walks to it."""

    def __init__(self, network, start, maximum_meters):
        self.network = network
        self.start = start
        self.maximum_meters = maximum_meters
        first, last = self._nodes(start.edge)
        waiting = [
            (start.gap + start.along, first, -1),
            (start.gap + network.meters(start.edge) - start.along, last, -1),
        ]
        heapq.heapify(waiting)
        self.distances = {}
        # The edge used to arrive at each junction, or -1 for the first one.
        self.arrivals = {}
        while waiting:
            distance, node, arrival = heapq.heappop(waiting)
            if node in self.distances:
                continue
            self.distances[node] = distance
            self.arrivals[node] = arrival
            for edge in network.node_edges[network.node_offsets[node]:network.node_offsets[node + 1]]:
                one, two = self._nodes(edge)
                other = two if one == node else one
                total = distance + network.meters(edge)
                if other not in self.distances and total <= maximum_meters:
                    heapq.heappush(waiting, (total, other, edge))

    def _nodes(self, edge):
        return self.network.edge_nodes[2 * edge], self.network.edge_nodes[2 * edge + 1]

    def _arrival(self, end):
        """Return the shortest distance to a snapped place, and the junction before it."""
        first, last = self._nodes(end.edge)
        choices = [
            (self.distances.get(first, math.inf) + end.along + end.gap, first),
            (
                self.distances.get(last, math.inf)
                + self.network.meters(end.edge) - end.along + end.gap,
                last,
            ),
        ]
        if end.edge == self.start.edge:
            choices.append((self.start.gap + abs(end.along - self.start.along) + end.gap, -1))
        return min(choices)

    def meters_to(self, longitude, latitude):
        """Return the walking distance, infinity beyond the limit, or None off the network."""
        end = self.network.snap(longitude, latitude)
        if end is None:
            return None
        meters, _ = self._arrival(end)
        return meters if meters <= self.maximum_meters else math.inf

    def path_to(self, longitude, latitude):
        """Return the path, or None off the network or beyond the limit."""
        end = self.network.snap(longitude, latitude)
        if end is None:
            return None
        meters, node = self._arrival(end)
        if meters > self.maximum_meters:
            return None
        if node < 0:
            points = self._between(self.start, end)
            footpath_meters = self._footpath_meters(end.edge, abs(end.along - self.start.along))
        else:
            pieces = [self._to_node(end, node)[::-1]]
            footpath_meters = self._footpath_meters(end.edge, self._meters_to_node(end, node))
            while (edge := self.arrivals[node]) >= 0:
                first, last = self._nodes(edge)
                line = self._line(edge)
                footpath_meters += self._footpath_meters(edge, self.network.meters(edge))
                pieces.append(line if last == node else line[::-1])
                node = first if last == node else last
            pieces.append(self._to_node(self.start, node))
            footpath_meters += self._footpath_meters(
                self.start.edge, self._meters_to_node(self.start, node),
            )
            points = [point for piece in reversed(pieces) for point in piece]
        points = [
            point for index, point in enumerate(points)
            if index == 0 or point != points[index - 1]
        ]
        return WalkingPath(points=points, meters=meters, footpath_meters=footpath_meters)

    def _footpath_meters(self, edge, meters):
        """Count a distance on an edge only when the edge is a footpath."""
        return meters if self.network.edge_footpaths[edge] else 0.0

    def _meters_to_node(self, snap, node):
        """Return the distance from a snapped place to a junction of its own edge."""
        first, last = self._nodes(snap.edge)
        rest = self.network.meters(snap.edge) - snap.along
        if first == last:
            return min(snap.along, rest)
        return snap.along if node == first else rest

    def _line(self, edge):
        points = self.network.edge_points
        return [self.network.point(index) for index in range(points[edge], points[edge + 1])]

    def _to_node(self, snap, node):
        """Follow a snapped place's own edge to one of its junctions."""
        points = self.network.edge_points
        place = (snap.longitude, snap.latitude)
        first, last = self._nodes(snap.edge)
        to_first = [place, *(
            self.network.point(index) for index in range(snap.segment, points[snap.edge] - 1, -1)
        )]
        to_last = [place, *(
            self.network.point(index) for index in range(snap.segment + 1, points[snap.edge + 1])
        )]
        if first == last:
            # Both ends of a loop are the same junction, so use the shorter side.
            return to_first if snap.along <= self.network.meters(snap.edge) / 2 else to_last
        return to_first if node == first else to_last

    def _between(self, start, end):
        """Follow one edge between two places on it."""
        if start.along > end.along:
            return self._between(end, start)[::-1]
        return [
            (start.longitude, start.latitude),
            *(self.network.point(index) for index in range(start.segment + 1, end.segment + 1)),
            (end.longitude, end.latitude),
        ]


_loading = Lock()


@cache
def _load_network():
    return WalkingNetwork.load(WALKING_NETWORK_PATH)


def walking_network():
    """Load the bundled network once per process."""
    with _loading:
        return _load_network()
