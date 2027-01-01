"""Turn OpenStreetMap streets and places into the street corners and landmarks used in guidance."""

import math
import re
from collections import Counter, defaultdict

from apps.shared.services.google_maps_service import GoogleMapsService

LANDMARK_FILTERS = {
    "amenity": (
        "school", "university", "college", "hospital", "place_of_worship",
        "marketplace", "bus_station", "police", "townhall", "library",
    ),
    "shop": ("mall", "supermarket", "department_store"),
    "tourism": ("attraction", "museum"),
    "leisure": ("park",),
}
# Larger roads come first when a corner has more than two street names.
ROAD_CLASSES = ("trunk", "primary", "secondary", "tertiary", "unclassified", "residential")
ABBREVIATIONS = {"Street": "St.", "Avenue": "Ave.", "Boulevard": "Blvd.", "Road": "Rd."}
STREET_WORDS = {"street", "avenue", "boulevard", "road", "drive", "extension"}
# Names such as "Formerly Plaza Fair" describe a place that passengers can no longer see.
CLOSED_PLACE = re.compile(r"\b(former|formerly|closed|demolished|defunct)\b", re.IGNORECASE)
# Buildings that people recognize from a moving jeepney, by rank. A name must also fit its type,
# because small shops and offices are often tagged as the larger place they belong to.
RIDE_LANDMARK_TYPES = (
    (1, "shop", "mall", r""),
    (1, "amenity", "hospital", r"hospital|medical|doctors"),
    (1, "amenity", "marketplace", r"market"),
    (1, "amenity", "bus_station", r"terminal"),
    (1, "amenity", "townhall", r"city hall|capitol"),
    (1, "amenity", "university", r"university"),
    (1, "tourism", "museum", r"museum|museo"),
    (1, "tourism", "attraction", r"fort|lookout|temple"),
    (2, "shop", "supermarket", r""),
    (2, "shop", "department_store", r""),
    (2, "amenity", "place_of_worship", r"parish|church|cathedral|basilica|shrine|temple|iglesia"),
    (2, "amenity", "college", r"college"),
    (2, "amenity", "townhall", r"barangay hall"),
    (2, "amenity", "police", r"police station"),
    (3, "amenity", "school", r"school|academy"),
    (3, "leisure", "park", r"plaza|park"),
)
# The names that people use for places with a longer name on the map.
LOCAL_PLACE_NAMES = {
    "Carbon Interim Public Market": "Carbon Market",
    "Carbon Unit 1 Public Market": "Carbon Market",
    "Carbon Unit 3 Public Market": "Carbon Market",
    "University of the Philippines Cebu": "UP Cebu",
}
# Names that are wrong, or too vague to look for.
HIDDEN_RIDE_LANDMARKS = {"cabancalan test market", "grocery store"}
# Longer names do not fit beside a pin or on one line of a step.
MAXIMUM_RIDE_LANDMARK_NAME = 40
# Divided roads cross at several nodes that a passenger sees as one corner.
SAME_CORNER_METERS = 45.0


def landmark_query(bounds):
    """Request named places that people commonly navigate by."""
    selectors = "".join(
        f'nwr[name][{key}~"^({"|".join(values)})$"];'
        for key, values in LANDMARK_FILTERS.items()
    )
    return f"[out:json][timeout:60][bbox:{_bounds(bounds)}];({selectors});out tags bb;"


def road_query(bounds):
    """Request named streets with their nodes, which reveal where they meet."""
    return (
        f'[out:json][timeout:60][bbox:{_bounds(bounds)}];'
        f'way[name][highway~"^({"|".join(ROAD_CLASSES)})$"];out body geom;'
    )


def _bounds(bounds):
    return ",".join(str(value) for value in bounds)


def _short_name(name):
    """Shorten common street words so that two names fit on a phone."""
    return " ".join(ABBREVIATIONS.get(word, word) for word in name.split())


def _same_street(first, second):
    """Treat a street and its extension as one street instead of a corner."""
    shorter, longer = sorted(
        (
            [word for word in name.casefold().split() if word not in STREET_WORDS]
            for name in (first, second)
        ),
        key=len,
    )
    return longer[:len(shorter)] == shorter


def _corner_streets(names):
    """Choose the two most important different streets at a junction."""
    ranked = sorted(names, key=lambda name: (names[name], name))
    for name in ranked[1:]:
        if not _same_street(ranked[0], name):
            return tuple(sorted((ranked[0], name), key=lambda street: (names[street], street)))
    return None


def build_corners(ways):
    """Return one named point for each street corner."""
    streets = defaultdict(dict)
    points = {}
    branches = Counter()
    for way in ways:
        name = way["tags"]["name"].strip()
        importance = ROAD_CLASSES.index(way["tags"]["highway"])
        nodes = way["nodes"]
        for index, (node, point) in enumerate(zip(nodes, way["geometry"], strict=True)):
            streets[node][name] = min(importance, streets[node].get(name, importance))
            points[node] = (point["lon"], point["lat"])
            branches[node] += (index > 0) + (index < len(nodes) - 1)

    clusters = defaultdict(list)
    for node in sorted(streets):
        # Two branches are one road whose name changes, not a corner.
        pair = _corner_streets(streets[node]) if branches[node] > 2 else None
        if pair is None:
            continue
        longitude, latitude = points[node]
        key = tuple(sorted(pair))
        for cluster in clusters[key]:
            first_longitude, first_latitude = cluster["points"][0]
            if GoogleMapsService.calculate_distance_meters(
                latitude, longitude, first_latitude, first_longitude,
            ) <= SAME_CORNER_METERS:
                cluster["points"].append(points[node])
                break
        else:
            clusters[key].append({"streets": pair, "points": [points[node]]})
    return sorted(
        [
            round(math.fsum(point[0] for point in cluster["points"]) / len(cluster["points"]), 6),
            round(math.fsum(point[1] for point in cluster["points"]) / len(cluster["points"]), 6),
            " corner ".join(_short_name(street) for street in cluster["streets"]),
        ]
        for group in clusters.values()
        for cluster in group
    )


def _box(element):
    """Return the west, south, east and north edges of a mapped area, or None for a single point."""
    bounds = element.get("bounds")
    return bounds and tuple(bounds[edge] for edge in ("minlon", "minlat", "maxlon", "maxlat"))


def _place_name(element):
    name = " ".join(element["tags"]["name"].split())
    return LOCAL_PLACE_NAMES.get(name, name)


def build_landmarks(elements):
    """Return one named point for each recognizable place."""
    landmarks = set()
    for element in elements:
        west, south, east, north = _box(element) or (
            element["lon"], element["lat"], element["lon"], element["lat"],
        )
        name = _place_name(element)
        if name and not CLOSED_PLACE.search(name):
            landmarks.add((round((west + east) / 2, 6), round((south + north) / 2, 6), name))
    return [list(landmark) for landmark in sorted(landmarks)]


def _ride_landmark_rank(tags, name):
    """Return how easily passengers recognize a place, where 1 is best, or None when it is unsuitable."""
    return min(
        (
            rank
            for rank, key, value, words in RIDE_LANDMARK_TYPES
            if tags.get(key) == value and re.search(words, name, re.IGNORECASE)
        ),
        default=None,
    )


def build_ride_landmarks(elements):
    """Return the edges, name and rank of each building that passengers can look for during a ride.

    Single points are left out. Most of them are small shops or offices, and their size is unknown.
    """
    landmarks = set()
    for element in elements:
        box = _box(element)
        name = _place_name(element)
        if (
            box is None
            or len(name) > MAXIMUM_RIDE_LANDMARK_NAME
            or name.casefold() in HIDDEN_RIDE_LANDMARKS
            or CLOSED_PLACE.search(name)
        ):
            continue
        rank = _ride_landmark_rank(element["tags"], name)
        if rank is not None:
            landmarks.add((*(round(edge, 6) for edge in box), name, rank))
    return [list(landmark) for landmark in sorted(landmarks)]
