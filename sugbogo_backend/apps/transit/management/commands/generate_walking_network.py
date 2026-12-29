"""Refresh the bundled walking network from OpenStreetMap."""

from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from apps.transit.management.commands.generate_place_names import (
    METRO_CEBU_BOUNDS,
    download_openstreetmap,
)
from apps.transit.services.walking_network_generation_service import build_network, walkway_query
from apps.transit.services.walking_network_service import WALKING_NETWORK_PATH

# A much smaller answer means a partial download, not that the city lost its streets.
MINIMUM_EDGES = 20_000


class Command(BaseCommand):
    """Write a new data file without touching the database."""

    help = "Download Metro Cebu streets and footpaths into the bundled walking network."

    def add_arguments(self, parser):
        """Allow a separate output file for comparison."""
        parser.add_argument("--output", type=Path, default=WALKING_NETWORK_PATH)

    def handle(self, *args, **options):
        """Replace the file only after the download looks complete."""
        response = download_openstreetmap(walkway_query(METRO_CEBU_BOUNDS))
        network = build_network(response["elements"])
        edges = len(network.edge_centimeters) if network else 0
        if edges < MINIMUM_EDGES:
            raise CommandError(f"Only {edges} street sections were returned. The existing file was kept.")
        network.save(options["output"], {
            "attribution": "© OpenStreetMap contributors",
            "license": "ODbL 1.0, https://www.openstreetmap.org/copyright",
            "downloaded_from": response["osm3s"]["timestamp_osm_base"],
            "bounds": METRO_CEBU_BOUNDS,
        })
        kilometers = sum(network.edge_centimeters) / 100_000
        self.stdout.write(f"Saved {edges} street sections, {kilometers:.0f} km in total.")
