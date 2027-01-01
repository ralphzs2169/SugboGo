"""Refresh the bundled street corners and landmarks from OpenStreetMap."""

import json
from pathlib import Path

import requests
from django.core.management.base import BaseCommand, CommandError

from apps.transit.services.place_name_generation_service import (
    build_corners,
    build_landmarks,
    build_ride_landmarks,
    landmark_query,
    road_query,
)
from apps.transit.services.place_name_service import PLACE_NAMES_PATH

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
# South, west, north, east: Metro Cebu from Talisay to Consolacion and Lapu-Lapu.
METRO_CEBU_BOUNDS = (10.22, 123.79, 10.42, 124.02)
# A much smaller answer means a partial download, not that the city lost its streets.
MINIMUM_CORNERS = 1000
MINIMUM_LANDMARKS = 200
MINIMUM_RIDE_LANDMARKS = 200


def download_openstreetmap(query):
    """Return a complete Overpass answer."""
    try:
        response = requests.post(
            OVERPASS_URL,
            data={"data": query},
            headers={"User-Agent": "place-name-generator/1.0"},
            timeout=150,
        )
        response.raise_for_status()
        result = response.json()
    except (requests.RequestException, ValueError) as error:
        raise CommandError(f"OpenStreetMap download failed: {error}") from error
    # Overpass reports timeouts as a remark in a successful response.
    if "remark" in result:
        raise CommandError(f"OpenStreetMap download was incomplete: {result['remark']}")
    return result


class Command(BaseCommand):
    """Write a new data file for review without touching the database."""

    help = "Download Metro Cebu street corners and landmarks into the bundled place name file."

    def add_arguments(self, parser):
        """Allow a separate output file for comparison."""
        parser.add_argument("--output", type=Path, default=PLACE_NAMES_PATH)

    def handle(self, *args, **options):
        """Replace the file only after both downloads look complete."""
        landmarks_response = download_openstreetmap(landmark_query(METRO_CEBU_BOUNDS))
        roads_response = download_openstreetmap(road_query(METRO_CEBU_BOUNDS))
        corners = build_corners(roads_response["elements"])
        landmarks = build_landmarks(landmarks_response["elements"])
        ride_landmarks = build_ride_landmarks(landmarks_response["elements"])
        if (
            len(corners) < MINIMUM_CORNERS
            or len(landmarks) < MINIMUM_LANDMARKS
            or len(ride_landmarks) < MINIMUM_RIDE_LANDMARKS
        ):
            raise CommandError(
                f"Only {len(corners)} corners, {len(landmarks)} landmarks and "
                f"{len(ride_landmarks)} ride landmarks were returned. "
                "The existing file was kept."
            )
        header = {
            "attribution": "© OpenStreetMap contributors",
            "license": "ODbL 1.0, https://www.openstreetmap.org/copyright",
            "downloaded_from": roads_response["osm3s"]["timestamp_osm_base"],
            "bounds": METRO_CEBU_BOUNDS,
        }
        # One place per line keeps future refreshes reviewable.
        sections = [
            f'"{name}": [\n{",\n".join(json.dumps(row, ensure_ascii=False) for row in rows)}\n]'
            for name, rows in (
                ("corners", corners),
                ("landmarks", landmarks),
                ("ride_landmarks", ride_landmarks),
            )
        ]
        content = f'{json.dumps(header, ensure_ascii=False)[:-1]},\n{",\n".join(sections)}\n}}\n'
        json.loads(content)
        options["output"].write_text(content, encoding="utf-8", newline="\n")
        self.stdout.write(
            f"Saved {len(corners)} corners, {len(landmarks)} landmarks and {len(ride_landmarks)} ride landmarks."
        )
