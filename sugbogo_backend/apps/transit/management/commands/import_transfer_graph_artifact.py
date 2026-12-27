"""Validate or backfill a completed file graph into a dedicated local PostGIS database."""

import json

from django.contrib.gis.geos import GEOSException
from django.core.management import BaseCommand, CommandError
from django.db import DatabaseError
from rest_framework.exceptions import APIException

from apps.transit.services.transfer_graph_artifact_service import TransferGraphArtifactImport


class Command(BaseCommand):
    help = "Validate a completed transfer graph or import it as an inactive database revision."

    def add_arguments(self, parser):
        """Require the source and local database identity, and opt in to persistence."""
        parser.add_argument("--artifact-directory", required=True)
        parser.add_argument("--confirm-database", required=True)
        parser.add_argument("--expected-graph-sha256")
        parser.add_argument("--maximum-pairs", type=int)
        parser.add_argument("--apply", action="store_true")

    def handle(self, *args, **options):
        """Preview by default or resume an explicitly confirmed inactive backfill."""
        apply = options["apply"]
        maximum_pairs = options["maximum_pairs"]
        if apply and not options["expected_graph_sha256"]:
            raise CommandError("--apply requires --expected-graph-sha256.")
        if maximum_pairs is not None and (not apply or maximum_pairs < 1):
            raise CommandError("--maximum-pairs requires --apply and a positive count.")
        try:
            artifact = TransferGraphArtifactImport(
                directory=options["artifact_directory"],
                confirmation=options["confirm_database"],
                expected_sha256=options["expected_graph_sha256"],
            )
            if apply:
                report = artifact.apply(maximum_pairs=maximum_pairs)
            else:
                report = artifact.preview()
        except (APIException, DatabaseError, GEOSException, KeyError, OSError, TypeError, ValueError) as error:
            raise CommandError(str(error)) from error
        return json.dumps(report, sort_keys=True)
