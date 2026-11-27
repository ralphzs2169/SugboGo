"""Verify and backfill completed graph artifacts without publishing transit changes."""

import hashlib
import ipaddress
from contextlib import closing, contextmanager
from itertools import zip_longest
from pathlib import Path

from django.db import connection, transaction
from rest_framework.exceptions import ValidationError

from apps.transit.models import JeepneyRouteVariant
from apps.transit.services import (
    coordinate_route_matching_service,
    development_connection_graph_service,
    route_connection_pair_builder,
    route_connection_service,
)
from apps.transit.services.development_connection_graph_index import (
    INDEX_NAME,
    DevelopmentConnectionGraphIndex,
    _file_identity,
)
from apps.transit.services.development_connection_graph_service import ARTIFACT_BYTES, digest, read_json
from apps.transit.services.managed_development_connection_index import ManagedDevelopmentConnectionIndex
from apps.transit.services.postgresql_connection_graph_reader import ordered_connections, stored_connection
from apps.transit.services.route_connection_service import iter_eligible_route_pairs
from apps.transit.services.transfer_graph_storage_service import (
    CONNECTION_INSERT_BATCH_SIZE,
    FINAL_PAIR_STATES,
    TransferGraphStorageService,
    validate_connection,
)
from apps.transit.services.transit_seed_service import TransitSeedService
from apps.transit.services.transit_spatial_validation_service import TransitSpatialValidationService
from apps.transit.transfer_graph_models import (
    TransferGraphConnection,
    TransferGraphPairResult,
    TransferGraphRevision,
)

PRODUCER_MODULES = {
    "discovery_source": route_connection_service,
    "matching_source": coordinate_route_matching_service,
    "builder_source": development_connection_graph_service,
    "pair_builder_source": route_connection_pair_builder,
}
# The historical checksums match the tracked pre-extraction sources, including their line endings.
LEGACY_DISCOVERY = "f9e6aa17a296c0fbd911b2045c81812775d410437dc3dbc444fd364479b609b4"
LEGACY_MATCHING = "e5accd70f6475a89195d8f2a1d3a35a17d80fa47daba7c78db22cb93e0ef1141"
LEGACY_BUILDERS = {
    "9b36ed542a11e2feb6b35a601c06c4d300fd9cd4d3e80680e48f3d78e32a4e29",  # 2575c660, LF
    "c58e79145505427e526f3b8b65c3abbeea605d045aa972a80b8be9335793d2f1",  # 7e180e96, CRLF
}
REVIEWED_REFACTOR = {
    "discovery_source": "74681ee036fc1ecc0f70d42a9dec623bc822e6dbe0917c8a66b39f98587c1207",
    "matching_source": "d83cf313bfc4ab6663f241f78bbbb8ee80dcf04bbe2fd3f5f7ae994c3bfc183b",
    "pair_builder_source": "b2e7bcab288900ba287143b3994a0cf926d767483851f062dae850c6a1627d4d",
}
LEGACY_LIMITS = [100_000, 250_000, 50_000, 134_217_728, 30]


def _file_sha256(path):
    """Hash a file incrementally without retaining the artifact in memory."""
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def _producer_sources():
    """Provide the current artifact source bytes in canonical checkout line endings."""
    return {
        name: Path(module.__file__).read_bytes().replace(b"\r\n", b"\n")
        for name, module in PRODUCER_MODULES.items()
    }


def artifact_discovery_profile(
    inventory,
    spatial_version,
):
    """Recognize an audited producer and keep artifact provenance separate from native builds."""
    current_sources = _producer_sources()
    current_hashes = {
        name: hashlib.sha256(source).hexdigest()
        for name, source in current_sources.items()
    }
    current = all(
        inventory.get(name) in (
            current_hashes[name],
            hashlib.sha256(source.replace(b"\n", b"\r\n")).hexdigest(),
        )
        for name, source in current_sources.items()
    )
    if current:
        profile = "current"
        limits = [
            route_connection_pair_builder.PAIR_EXACT_CHECKS,
            route_connection_pair_builder.PAIR_GENERATED_POSITIONS,
            route_connection_pair_builder.PAIR_RETAINED_CONNECTIONS,
            route_connection_pair_builder.PAIR_PYTHON_BYTES,
            route_connection_pair_builder.PAIR_SECONDS,
        ]
    elif (
        "pair_builder_source" not in inventory
        and inventory.get("discovery_source") == LEGACY_DISCOVERY
        and inventory.get("matching_source") == LEGACY_MATCHING
        and inventory.get("builder_source") in tuple(LEGACY_BUILDERS)
        and all(current_hashes[name] == expected for name, expected in REVIEWED_REFACTOR.items())
    ):
        profile = "reviewed_pre_extraction"
        limits = LEGACY_LIMITS
    else:
        raise ValueError("Artifact discovery sources are incompatible or have not been reviewed.")
    if inventory.get("limits") != limits or inventory.get("spatial_version") != spatial_version:
        raise ValueError("Artifact discovery limits or producing PostGIS version do not match the target.")

    fingerprint = digest({
        "provenance": "verified_file_graph_v1",
        "profile": profile,
        "sources": {
            name: inventory.get(name)
            for name in current_sources
        },
        "limits": limits,
        "spatial_version": spatial_version,
    })
    return profile, fingerprint


def _managed_inventory():
    """Read the same structurally eligible inventory and labels as Explorer routing."""
    rows = JeepneyRouteVariant.objects.order_by("pk").values_list(
        "pk",
        "JRT_ID_id",
        "JRT_ID__JRT_CODE",
        "JRV_GEOMETRY",
        "JRV_ORIGIN_ID__TRPT_NAME",
        "JRV_DESTINATION_ID__TRPT_NAME",
    )
    inventory = {}
    for variant_id, route_id, code, geometry, origin, destination in rows:
        try:
            TransitSpatialValidationService.validate_geometry(geometry)
        except ValidationError:
            continue
        inventory[variant_id] = (route_id, code, geometry, origin, destination)
    return inventory


def _inventory_fingerprint(inventory):
    """Bind import resumption to managed IDs, ordered geometry, code, and labels."""
    return digest([
        [variant_id, route_id, code, geometry.hexewkb.decode(), origin, destination]
        for variant_id, (route_id, code, geometry, origin, destination) in inventory.items()
    ])


def artifact_source_key(
    index,
    index_sha256,
):
    """Bind a verified revision, graph hash and index hash to an import source."""
    return digest({
        "kind": "transfer_graph_artifact_import_v1",
        "revision": index.revision,
        "graph": index.graph_sha256,
        "index": index_sha256,
    })


def artifact_import_key(
    source_key,
    inventory_fingerprint,
):
    """Bind an artifact source to the exact managed inventory used during import."""
    return digest({"source": source_key, "managed_inventory": inventory_fingerprint})


@contextmanager
def _import_lock(import_key):
    """Keep one session responsible for an import while committing each pair separately."""
    lock_id = int.from_bytes(bytes.fromhex(import_key)[:8], "big", signed=True)
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_try_advisory_lock(%s)", [lock_id])
        acquired = cursor.fetchone()[0]
    if not acquired:
        raise ValueError("An import for this artifact is already running.")
    try:
        yield
    finally:
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_unlock(%s)", [lock_id])


class TransferGraphArtifactImport:
    """Reuse the file reader to validate and copy a graph into an inactive revision."""

    def __init__(
        self,
        *,
        directory,
        confirmation,
        expected_sha256=None,
    ):
        """Verify the local target, producer, file integrity, and complete one-to-one mapping."""
        target = TransitSeedService.validate_database(confirmation)
        with connection.cursor() as cursor:
            cursor.execute("SELECT current_database(), inet_server_addr()::text, PostGIS_Full_Version()")
            database, address, spatial_version = cursor.fetchone()
        if database != target or not address or not ipaddress.ip_interface(address).is_loopback:
            raise ValueError("The connected database is not the confirmed local PostGIS target.")

        self.directory = Path(directory)
        index_path = self.directory / INDEX_NAME
        index_identity = _file_identity(index_path.stat())
        self.index = DevelopmentConnectionGraphIndex(self.directory)
        self.index_sha256 = _file_sha256(index_path)
        if _file_identity(index_path.stat()) != index_identity:
            raise ValueError("Artifact index changed during verification.")
        inventory = read_json(self.directory / "inventory.json")
        if digest(inventory) != self.index.revision:
            raise ValueError("Artifact inventory changed during verification.")
        self.profile, self.discovery_fingerprint = artifact_discovery_profile(inventory, spatial_version)
        self.graph_sha256 = self.index.graph_sha256
        if expected_sha256 is not None and self.graph_sha256 != expected_sha256:
            raise ValueError("Artifact graph checksum does not match explicit confirmation.")
        if _file_sha256(self.directory / "graph.jsonl") != self.graph_sha256:
            raise ValueError("Artifact graph checksum does not match its manifest.")

        self.inventory = _managed_inventory()
        self.inventory_fingerprint = _inventory_fingerprint(self.inventory)
        managed_geometries = {variant_id: row[2] for variant_id, row in self.inventory.items()}
        managed_codes = {variant_id: row[1] for variant_id, row in self.inventory.items()}
        self.reader = ManagedDevelopmentConnectionIndex(
            index=self.index,
            route_geometries=managed_geometries,
            route_codes=managed_codes,
        )
        if self.reader.uncovered_variant_ids:
            raise ValueError("The artifact does not cover every eligible managed direction.")
        self.pairs = tuple(iter_eligible_route_pairs(managed_geometries, managed_codes))
        self.record_count = 0
        for low, high in self.pairs:
            for source, target in ((low, high), (high, low)):
                block = self.reader.block(source, target)
                if block.length > ARTIFACT_BYTES:
                    raise ValueError("An artifact direction exceeds the bounded import block size.")
                self.record_count += block.count
        self.confirmed_sha256 = expected_sha256
        self.source_key = artifact_source_key(self.index, self.index_sha256)
        self.import_key = artifact_import_key(self.source_key, self.inventory_fingerprint)

    def _report(self):
        """Return stable provenance and progress without exposing route rows."""
        return {
            "artifact_revision": self.index.revision,
            "graph_sha256": self.graph_sha256,
            "index_sha256": self.index_sha256,
            "discovery_profile": self.profile,
            "discovery_fingerprint": self.discovery_fingerprint,
            "variants": len(self.inventory),
            "pairs": len(self.pairs),
            "records": self.record_count,
        }

    def preview(self):
        """Validate every typed connection in bounded blocks and write no database rows."""
        records = 0
        for low, high in self.pairs:
            for source, target in ((low, high), (high, low)):
                for link in self.reader.connections(source, target):
                    validate_connection(link, self.inventory[source][2], self.inventory[target][2])
                    records += 1
        self._check_artifact_current()
        if records != self.record_count:
            raise ValueError("Artifact records do not match the verified directed counts.")
        return {**self._report(), "status": "validated"}

    def _check_artifact_current(self):
        """Reject replacement of the pinned source while a backfill is running."""
        self.index.variant_identities()
        if _file_sha256(self.directory / INDEX_NAME) != self.index_sha256:
            raise ValueError("Artifact index changed during import.")

    @transaction.atomic
    def _start(self):
        """Create one draft and its complete immutable inventory before copying pairs."""
        revision, created = TransferGraphRevision.objects.get_or_create(
            TGRV_ARTIFACT_IMPORT_KEY=self.import_key,
            defaults={
                "TGRV_ARTIFACT_REVISION": self.index.revision,
                "TGRV_DISCOVERY_FINGERPRINT": self.discovery_fingerprint,
            },
        )
        if revision.TGRV_DISCOVERY_FINGERPRINT != self.discovery_fingerprint:
            raise ValueError("The resumed revision has different discovery provenance.")
        if created:
            for variant_id, (route_id, code, geometry, origin, destination) in self.inventory.items():
                TransferGraphStorageService.add_snapshot(
                    revision_id=revision.pk,
                    variant_id=variant_id,
                    route_id=route_id,
                    route_code=code,
                    geometry=geometry,
                    origin_name=origin,
                    destination_name=destination,
                )
        return revision

    def _import_pair(
        self,
        membership,
        low,
        high,
    ):
        """Complete or verify a result inside the transaction that links its membership."""
        result = TransferGraphPairResult.objects.select_for_update().get(pk=membership.TGPR_ID_id)
        if result.TGPR_STATE in FINAL_PAIR_STATES:
            summaries = {row.TGDR_REVERSED: row for row in result.directions.all()}
            for reverse, source, target in ((False, low, high), (True, high, low)):
                summary = summaries[reverse]
                if summary.TGDR_CONNECTION_COUNT != self.reader.block(source, target).count:
                    raise ValueError("Stored pair counts differ from the artifact.")
                rows = ordered_connections(summary.pk).iterator(
                    chunk_size=CONNECTION_INSERT_BATCH_SIZE,
                )
                # Close the server cursor before the enclosing savepoint can roll back.
                with closing(rows):
                    stored = (stored_connection(row, source, target) for row in rows)
                    for existing, incoming in zip_longest(stored, self.reader.connections(source, target)):
                        if existing != incoming:
                            raise ValueError("Stored pair connections differ from the artifact.")
            return False

        # Only unfinished staging rows for this artifact provenance can be retried here.
        if result.directions.exists():
            TransferGraphConnection.objects.filter(TGDR_ID__TGPR_ID=result).delete()
            result.directions.all().delete()
        if result.TGPR_STATE != TransferGraphPairResult.State.PENDING:
            result.TGPR_STATE = TransferGraphPairResult.State.PENDING
            result.save(update_fields=["TGPR_STATE", "TGPR_UPDATED_AT"])

        def connections():
            """Yield one authenticated artifact direction at a time."""
            yield from self.reader.connections(low, high)
            yield from self.reader.connections(high, low)

        completed = TransferGraphStorageService.complete_pair(
            membership_id=membership.pk,
            computation_fingerprint=self.discovery_fingerprint,
            connections=connections(),
        )
        counts = dict(completed.directions.values_list("TGDR_REVERSED", "TGDR_CONNECTION_COUNT"))
        if counts != {False: self.reader.block(low, high).count, True: self.reader.block(high, low).count}:
            raise ValueError("Imported directed counts differ from the artifact.")
        return True

    @transaction.atomic
    def _finish(
        self,
        revision,
        *,
        complete,
    ):
        """Fence the final inventory check against all writers, then seal a complete revision."""
        self._check_artifact_current()
        with connection.cursor() as cursor:
            cursor.execute("SET LOCAL lock_timeout = '10s'")
        TransitSpatialValidationService.lock_network()
        with connection.cursor() as cursor:
            cursor.execute('LOCK TABLE "TRANSIT_POINT", "JEEPNEY_ROUTE", "JEEPNEY_ROUTE_VARIANT" IN SHARE MODE')
        if _inventory_fingerprint(_managed_inventory()) != self.inventory_fingerprint:
            raise ValueError("Managed transit inventory changed during import. The draft remains inactive.")
        if complete:
            TransferGraphStorageService.seal_revision(revision.pk)

    def apply(
        self,
        *,
        maximum_pairs=None,
    ):
        """Persist bounded pair transactions, leaving the active graph pointer untouched."""
        if self.confirmed_sha256 is None:
            raise ValueError("Applying an import requires explicit confirmation of the graph checksum.")
        if maximum_pairs is not None and maximum_pairs < 1:
            raise ValueError("The maximum pair count must be positive.")
        with _import_lock(self.source_key):
            revision = self._start()
            report = {**self._report(), "database_revision_id": revision.pk}
            if revision.TGRV_STATE == TransferGraphRevision.State.SEALED:
                self._finish(revision, complete=False)
                return {**report, "status": "sealed", "imported": 0, "reused": len(self.pairs), "pending": 0}
            if revision.TGRV_STATE != TransferGraphRevision.State.BUILDING:
                raise ValueError("The artifact import revision cannot be resumed.")
            imported = 0
            attempted = 0
            completed_memberships = set(revision.pair_memberships.filter(
                TGPR_ID__TGPR_STATE__in=FINAL_PAIR_STATES,
            ).values_list("TGMP_LOW__TGVS_VARIANT_ID", "TGMP_HIGH__TGVS_VARIANT_ID"))
            reused = len(completed_memberships)
            for low, high in self.pairs:
                if (low, high) in completed_memberships:
                    continue
                if maximum_pairs is not None and attempted >= maximum_pairs:
                    break
                attempted += 1
                forward = self.reader.block(low, high)
                reverse = self.reader.block(high, low)
                # A reused result becomes a resumable membership only after its contents match.
                with transaction.atomic():
                    membership = TransferGraphStorageService.link_pair(
                        revision_id=revision.pk,
                        first_variant_id=low,
                        second_variant_id=high,
                        artifact_byte_costs=(forward.length, reverse.length),
                    )
                    if self._import_pair(membership, low, high):
                        imported += 1
                    else:
                        reused += 1

            pending = len(self.pairs) - imported - reused
            self._finish(revision, complete=pending == 0)
            return {
                **report,
                "status": "partial" if pending else "sealed",
                "imported": imported,
                "reused": reused,
                "pending": pending,
            }
