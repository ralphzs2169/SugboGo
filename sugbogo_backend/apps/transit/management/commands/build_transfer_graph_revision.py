"""Preview or build an inactive incremental graph on a dedicated local database."""

import ipaddress
import json
from pathlib import Path

from django.contrib.gis.geos import GEOSException
from django.core.management import BaseCommand, CommandError
from django.db import DatabaseError, connection
from rest_framework.exceptions import APIException

from apps.transit.services.development_connection_graph_service import ARTIFACT_BYTES, read_json
from apps.transit.services.incremental_transfer_graph_service import IncrementalTransferGraph
from apps.transit.services.transfer_graph_artifact_service import _file_sha256
from apps.transit.services.transfer_graph_inventory import GraphInventory
from apps.transit.services.transit_seed_service import TransitSeedService
from apps.transit.transfer_graph_models import TransferGraphRevision


class Command(BaseCommand):
    help = "Preview, build or resume an inactive graph revision in a dedicated local PostGIS database."

    def add_arguments(self, parser):
        """Require a source revision, explicit inventory and database confirmation."""
        parser.add_argument("--base-revision", required=True, type=int)
        parser.add_argument(
            "--target-inventory",
            required=True,
            help="Graph inventory JSON path, or 'base' to use the sealed snapshots.",
        )
        parser.add_argument("--confirm-database", required=True)
        parser.add_argument("--artifact-directory")
        parser.add_argument("--prepare-baseline", action="store_true")
        parser.add_argument("--maximum-pairs", type=int)
        parser.add_argument("--apply", action="store_true")

    def handle(self, *args, **options):
        """Plan without discovery by default, or apply and resume an explicit local build."""
        apply = options["apply"]
        maximum_pairs = options["maximum_pairs"]
        if maximum_pairs is not None and (not apply or maximum_pairs < 1):
            raise CommandError("--maximum-pairs requires --apply and a positive count.")
        try:
            target_database = TransitSeedService.validate_database(options["confirm_database"])
            with connection.cursor() as cursor:
                cursor.execute("SELECT current_database(), inet_server_addr()::text")
                database, address = cursor.fetchone()
            if database != target_database or not address or not ipaddress.ip_interface(address).is_loopback:
                raise ValueError("The connected database is not the confirmed local PostGIS target.")
            base_id = options["base_revision"]
            check_input = None
            if options["target_inventory"] == "base":
                revision = TransferGraphRevision.objects.get(pk=base_id)
                target = GraphInventory.from_revision(revision)
            else:
                path = Path(options["target_inventory"])
                if path.stat().st_size > ARTIFACT_BYTES:
                    raise ValueError("The target inventory exceeds the graph input size limit.")
                checksum = _file_sha256(path)
                target = GraphInventory.from_payload(read_json(path))

                def check_input():
                    """Fence file edits across the read, build and final seal."""
                    if _file_sha256(path) != checksum:
                        raise ValueError("The target inventory file changed. Plan a new build.")

                check_input()
            service = IncrementalTransferGraph(
                base_revision_id=base_id,
                target=target,
                prepare_baseline=options["prepare_baseline"],
            )
            if apply:
                report = service.build(
                    artifact_directory=options["artifact_directory"],
                    maximum_pairs=maximum_pairs,
                    check_input=check_input,
                )
            else:
                report = service.preview()
        except (
            APIException,
            DatabaseError,
            GEOSException,
            TransferGraphRevision.DoesNotExist,
            OSError,
            TypeError,
            KeyError,
            ValueError,
        ) as error:
            raise CommandError(str(error)) from error
        return json.dumps(report, sort_keys=True)
