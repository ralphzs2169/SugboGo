"""Pin database graph snapshots and preserve a consistent legacy read window."""

from contextlib import contextmanager
from dataclasses import dataclass

from django.db import connection, transaction

from apps.transit.services.postgresql_connection_graph_reader import PostgreSQLConnectionGraphReader
from apps.transit.services.transfer_graph_inventory import GraphInventory
from apps.transit.services.transfer_graph_publication_service import publication_enabled
from apps.transit.services.transit_spatial_validation_service import SPATIAL_WRITE_LOCK
from apps.transit.transfer_graph_models import TransferGraphActiveRevision


@dataclass(frozen=True)
class PublishedTransitRead:
    """Read one immutable graph and the exact inventory it covers."""

    inventory: GraphInventory
    reader: PostgreSQLConnectionGraphReader

    @classmethod
    def load(cls):
        """Resolve the active pointer once, then hydrate only the pinned sealed revision."""
        pointer = TransferGraphActiveRevision.objects.select_related("TGRV_ID").get(pk=1)
        return cls(
            inventory=GraphInventory.from_revision(pointer.TGRV_ID),
            reader=PostgreSQLConnectionGraphReader(pointer.TGRV_ID_id),
        )


@contextmanager
def consistent_transit_read():
    """Keep multi-query legacy reads coherent while a staged network is published."""
    if not publication_enabled():
        yield
        return
    enclosed = connection.in_atomic_block
    with transaction.atomic():
        with connection.cursor() as cursor:
            if enclosed:
                # An enclosing transaction may already have established its snapshot.
                cursor.execute("SELECT pg_advisory_xact_lock_shared(%s)", [SPATIAL_WRITE_LOCK])
            else:
                cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        yield
