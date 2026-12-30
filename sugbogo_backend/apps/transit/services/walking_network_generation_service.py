"""Turn OpenStreetMap streets and footpaths into the compact network used for walking paths."""

import math
from array import array
from collections import Counter, defaultdict
from itertools import pairwise

from apps.transit.services.place_name_service import planar_offset
from apps.transit.services.walking_network_service import CELL_DEGREES, COORDINATE_SCALE, WalkingNetwork

WALKABLE_CLASSES = (
    "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link",
    "tertiary", "tertiary_link", "unclassified", "residential", "living_street", "service",
    "road", "track", "pedestrian", "footway", "path", "steps", "cycleway",
)
FOOT_ALLOWED = {"yes", "permissive", "designated"}
CLOSED = {"no", "private"}
# A driveway usually ends at someone's gate, even when nobody mapped the gate.
PRIVATE_SERVICES = {"driveway", "drive-through"}
FOOTPATH_CLASSES = ("footway", "path", "steps")
# These run beside or across a street, which every map shows.
STREET_FOOTWAYS = {"sidewalk", "crossing", "traffic_island"}
# Smaller pieces are courtyards and mapping errors that lead nowhere.
MINIMUM_COMPONENT_METERS = 1000.0


def walkway_query(bounds):
    """Request every walkable way with its nodes, and the barriers on those ways."""
    box = ",".join(str(value) for value in bounds)
    return (
        f'[out:json][timeout:120][bbox:{box}];'
        f'way[highway~"^({"|".join(WALKABLE_CLASSES)})$"]->.ways;'
        ".ways out body geom qt;node(w.ways)[barrier];out body qt;"
    )


def is_public_walkway(tags):
    """Exclude ways that a passenger may not use on foot."""
    foot = tags.get("foot")
    if foot in FOOT_ALLOWED:
        return True
    return (
        foot not in CLOSED
        and tags.get("access") not in CLOSED
        and tags.get("service") not in PRIVATE_SERVICES
    )


def is_footpath(tags):
    """Detect a way that other maps can miss, because it is away from every street."""
    return tags["highway"] in FOOTPATH_CLASSES and tags.get("footway") not in STREET_FOOTWAYS


def _blocks_walking(tags):
    """Detect a gate or other barrier that is closed to the public."""
    if tags.get("foot") in FOOT_ALLOWED:
        return False
    return (
        tags.get("foot") in CLOSED
        or tags.get("access") in CLOSED
        or tags.get("locked") == "yes"
        or tags["barrier"] in ("wall", "fence")
    )


def _length(points):
    return math.fsum(math.hypot(*planar_offset(*end, *start)) for start, end in pairwise(points))


def build_network(elements):
    """Join walkable ways into edges between junctions, or return None without any."""
    blocked = {
        element["id"]
        for element in elements
        if element["type"] == "node" and _blocks_walking(element["tags"])
    }
    lines = []
    for way in elements:
        if way["type"] != "way" or not is_public_walkway(way["tags"]):
            continue
        # A closed barrier becomes a dead end on each side.
        nodes = [
            (node, way["id"], index) if node in blocked else node
            for index, node in enumerate(way["nodes"])
        ]
        points = [(point["lon"], point["lat"]) for point in way["geometry"]]
        footpath = is_footpath(way["tags"])
        start = 0
        for index, node in enumerate(nodes):
            if type(node) is tuple and 0 < index < len(nodes) - 1:
                lines.append((nodes[start:index + 1], points[start:index + 1], footpath))
                # The other side of the barrier is a different place.
                nodes[index] = (*node, "after")
                start = index
        lines.append((nodes[start:], points[start:], footpath))

    uses = Counter()
    for nodes, _, _ in lines:
        for index, node in enumerate(nodes):
            uses[node] += 2 if index in (0, len(nodes) - 1) else 1
    edges = []
    for nodes, points, footpath in lines:
        start = 0
        for index in range(1, len(nodes)):
            if index == len(nodes) - 1 or uses[nodes[index]] > 1:
                line = points[start:index + 1]
                if (length := _length(line)) > 0:
                    edges.append((nodes[start], nodes[index], line, length, footpath))
                start = index
    edges = _connected(_merged(edges))
    return _packed(edges) if edges else None


def _merged(edges):
    """Join two edges that meet where nothing else does, such as one street split into two ways."""
    edges = dict(enumerate(edges))
    touching = defaultdict(list)
    for key, (first, last, *_) in edges.items():
        touching[first].append(key)
        touching[last].append(key)
    for node, keys in touching.items():
        if len(keys) != 2 or keys[0] == keys[1]:
            continue
        one, two = edges[keys[0]], edges[keys[1]]
        if one[4] != two[4]:
            # Keep a footpath apart from the street that it continues.
            continue
        del edges[keys[1]]
        first, _, line, length = one[:4] if one[1] == node else (one[1], one[0], one[2][::-1], one[3])
        _, last, rest, more = two[:4] if two[0] == node else (two[1], two[0], two[2][::-1], two[3])
        edges[keys[0]] = (first, last, line + rest[1:], length + more, one[4])
        touching[last][touching[last].index(keys[1])] = keys[0]
    return list(edges.values())


def _connected(edges):
    """Drop pieces that are too small to lead anywhere."""
    parent = {}

    def root(node):
        parent.setdefault(node, node)
        while parent[node] != node:
            parent[node] = parent[parent[node]]
            node = parent[node]
        return node

    for first, last, *_ in edges:
        parent[root(first)] = root(last)
    lengths = Counter()
    for first, _, _, length, _ in edges:
        lengths[root(first)] += length
    return [edge for edge in edges if lengths[root(edge[0])] >= MINIMUM_COMPONENT_METERS]


def _packed(edges):
    """Store the edges in flat arrays with an index of junctions and a grid of segments."""
    numbers = {}
    adjacent = defaultdict(list)
    arrays = {name: array(kind) for name, kind in WalkingNetwork.ARRAYS.items()}
    arrays["edge_points"].append(0)
    segments = defaultdict(list)
    for index, (first, last, line, length, footpath) in enumerate(edges):
        ends = [numbers.setdefault(node, len(numbers)) for node in (first, last)]
        arrays["edge_nodes"].extend(ends)
        arrays["edge_centimeters"].append(round(length * 100))
        arrays["edge_footpaths"].append(footpath)
        for node in dict.fromkeys(ends):
            adjacent[node].append(index)
        offset = arrays["edge_points"][-1]
        for position, (longitude, latitude) in enumerate(line):
            arrays["longitudes"].append(round(longitude * COORDINATE_SCALE))
            arrays["latitudes"].append(round(latitude * COORDINATE_SCALE))
            if position:
                for cell in _cells(line[position - 1], line[position]):
                    segments[cell].append(offset + position - 1)
        arrays["edge_points"].append(offset + len(line))

    arrays["node_offsets"].append(0)
    for node in range(len(numbers)):
        arrays["node_edges"].extend(adjacent[node])
        arrays["node_offsets"].append(len(arrays["node_edges"]))
    west, east = (choose(cell[0] for cell in segments) for choose in (min, max))
    south, north = (choose(cell[1] for cell in segments) for choose in (min, max))
    arrays["cell_offsets"].append(0)
    for row in range(south, north + 1):
        for column in range(west, east + 1):
            arrays["cell_segments"].extend(segments.get((column, row), ()))
            arrays["cell_offsets"].append(len(arrays["cell_segments"]))
    return WalkingNetwork(grid=(west, south, east - west + 1, north - south + 1), **arrays)


def _cells(start, end):
    """List the grid cells that a segment's bounds cover."""
    columns, rows = (
        range(math.floor(min(pair) / CELL_DEGREES), math.floor(max(pair) / CELL_DEGREES) + 1)
        for pair in zip(start, end, strict=True)
    )
    return [(column, row) for row in rows for column in columns]
