"""Activate the first sealed native graph in a dedicated local integration database."""

import ipaddress

from django.core.management.base import BaseCommand, CommandError
from django.db import DatabaseError, connection, transaction
from rest_framework.exceptions import ValidationError

from apps.transit.services.postgresql_connection_graph_reader import PostgreSQLConnectionGraphReader
from apps.transit.services.staged_transit_network import current_network, graph_inventory, lock_transit_writes
from apps.transit.services.transfer_graph_inventory import GraphInventory
from apps.transit.services.transfer_graph_logical_budget import LOGICAL_BYTE_VERSION
from apps.transit.services.transfer_graph_publication_service import publication_enabled
from apps.transit.services.transfer_graph_storage_service import TransferGraphStorageService, discovery_fingerprint
from apps.transit.transfer_graph_models import TransferGraphActiveRevision, TransferGraphRevision


class Command(BaseCommand):
    help = "Activate the first prepared native graph in a confirmed local test database."

    def add_arguments(self, parser):
        """Require an explicit sealed revision and database confirmation."""
        parser.add_argument("--revision", required=True, type=int)
        parser.add_argument("--confirm-database", required=True)

    def handle(self, *args, **options):
        """Validate the native graph and published inventory before creating the singleton."""
        config = connection.settings_dict
        database = options["confirm_database"]
        if (
            not database.startswith("test_")
            or config["NAME"] != database
            or config["ENGINE"] != "django.contrib.gis.db.backends.postgis"
            or config["HOST"] not in {"127.0.0.1", "::1"}
        ):
            raise CommandError("Confirm an exact local PostGIS test_ database over loopback.")
        if not publication_enabled():
            raise CommandError("Enable transit publication and disable both file graph modes.")

        try:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute("SELECT current_database(), inet_server_addr()::text")
                    connected_database, address = cursor.fetchone()
                if (
                    connected_database != database
                    or not address
                    or not ipaddress.ip_interface(address).is_loopback
                ):
                    raise CommandError("The connected database is not the confirmed loopback target.")

                lock_transit_writes()
                if TransferGraphActiveRevision.objects.select_for_update().exists():
                    raise CommandError("An active revision already exists.")
                revision = TransferGraphRevision.objects.select_for_update().get(
                    pk=options["revision"],
                )
                if (
                    revision.TGRV_STATE != TransferGraphRevision.State.SEALED
                    or revision.TGRV_ARTIFACT_REVISION is not None
                    or revision.TGRV_LOGICAL_BYTE_VERSION != LOGICAL_BYTE_VERSION
                    or revision.TGRV_DISCOVERY_FINGERPRINT != discovery_fingerprint(logical_byte_budget=True)
                ):
                    raise CommandError("The revision must be sealed for the current native discovery profile.")
                if graph_inventory(current_network(), validate=True) != GraphInventory.from_revision(revision):
                    raise CommandError("The published transit inventory does not match the sealed graph.")

                TransferGraphStorageService.validate_revision_memberships(revision)
                PostgreSQLConnectionGraphReader(revision.pk)
                TransferGraphActiveRevision.objects.create(TGRV_ID=revision)
        except TransferGraphRevision.DoesNotExist as error:
            raise CommandError("The requested graph revision does not exist.") from error
        except (DatabaseError, ValidationError, ValueError) as error:
            raise CommandError(str(error)) from error
        return f"Activated graph revision {revision.pk} in {database}."
