"""Verify historical results by replaying individual pairs without changing their provenance."""

import hashlib
from contextlib import closing
from dataclasses import dataclass, replace
from pathlib import Path

from django.db import OperationalError, connection, transaction
from rest_framework.exceptions import ValidationError

from apps.transit.services.development_connection_graph_index import (
    INDEX_NAME,
    DevelopmentConnectionGraphIndex,
    _file_identity,
)
from apps.transit.services.development_connection_graph_service import ARTIFACT_BYTES, digest, read_json
from apps.transit.services.managed_development_connection_index import ManagedDevelopmentConnectionIndex
from apps.transit.services.native_transfer_graph_service import build_complete_pair
from apps.transit.services.postgresql_connection_graph_reader import ordered_connections, stored_connection
from apps.transit.services.route_connection_pair_builder import RouteConnectionPairResult
from apps.transit.services.route_connection_service import RouteConnectionDiscoveryProgress
from apps.transit.services.transfer_graph_artifact_service import (
    _file_sha256,
    _inventory_fingerprint,
    artifact_discovery_profile,
    artifact_import_key,
    artifact_source_key,
)
from apps.transit.services.transfer_graph_logical_budget import logical_connection_line, register_artifact_logical_ids
from apps.transit.services.transfer_graph_storage_service import FINAL_PAIR_STATES, discovery_fingerprint
from apps.transit.transfer_graph_models import (
    TransferGraphPairCompatibility,
    TransferGraphRevision,
    TransferGraphRevisionPair,
    TransferGraphRouteSnapshot,
)


@dataclass(frozen=True)
class PairReplay:
    """Describe whether both complete directional blocks matched the authenticated source."""

    membership_id: int
    native_fingerprint: str
    logical_ids: tuple[int, int]
    record_sha256: str
    counts: tuple[int, int]
    endpoint_fingerprints: tuple[str, str]
    native_result: RouteConnectionPairResult
    native_progress: RouteConnectionDiscoveryProgress
    artifact_order_progress: RouteConnectionDiscoveryProgress | None
    artifact_order_matches_native: bool | None
    reason: str | None

    @property
    def eligible(self) -> bool:
        """Expose eligibility only when every exact comparison passed."""
        return self.reason is None


def _block_signatures(
    connections,
    pair,
    logical_ids,
):
    """Hash the original order within each direction using the versioned byte encoding."""
    forward, reverse = pair, pair[::-1]
    hashes = {direction: hashlib.sha256() for direction in (forward, reverse)}
    counts = dict.fromkeys(hashes, 0)
    sizes = dict.fromkeys(hashes, 0)
    for link in connections:
        direction = (link.from_variant_id, link.to_variant_id)
        if direction not in hashes:
            raise ValidationError("Replayed connection does not belong to the source pair.")
        payload = logical_connection_line(link, logical_ids)
        hashes[direction].update(payload)
        counts[direction] += 1
        sizes[direction] += len(payload)
    return tuple((counts[direction], sizes[direction], hashes[direction].hexdigest()) for direction in hashes)


class ArtifactPairVerifier:
    """Bind selected replays to a sealed artifact import's exact source and inventory."""

    def __init__(
        self,
        *,
        source_revision_id,
        directory,
    ):
        """Verify source hashes and map the artifact to immutable snapshots rather than live routes."""
        header = TransferGraphRevision.objects.values_list(
            "TGRV_STATE",
            "TGRV_ARTIFACT_REVISION",
            "TGRV_ARTIFACT_IMPORT_KEY",
            "TGRV_DISCOVERY_FINGERPRINT",
        ).get(pk=source_revision_id)
        state, artifact_revision, import_key, producer_key = header
        if state != TransferGraphRevision.State.SEALED or artifact_revision is None or import_key is None:
            raise ValidationError("Compatibility verification requires a sealed artifact import.")
        directory = Path(directory)
        index_path = directory / INDEX_NAME
        index_identity = _file_identity(index_path.stat())
        index = DevelopmentConnectionGraphIndex(directory)
        index_hash = _file_sha256(index_path)
        if _file_identity(index_path.stat()) != index_identity or index.revision != artifact_revision:
            raise ValueError("Artifact index does not match the sealed import.")
        inventory = read_json(directory / "inventory.json")
        if digest(inventory) != index.revision or _file_sha256(directory / "graph.jsonl") != index.graph_sha256:
            raise ValueError("Artifact inventory or graph checksum is invalid.")
        with connection.cursor() as cursor:
            cursor.execute("SELECT PostGIS_Full_Version()")
            spatial_version = cursor.fetchone()[0]
        _, artifact_fingerprint = artifact_discovery_profile(inventory, spatial_version)
        if artifact_fingerprint != producer_key:
            raise ValueError("Artifact producer does not match the sealed import.")

        rows = TransferGraphRouteSnapshot.objects.filter(TGRV_ID_id=source_revision_id).order_by(
            "TGVS_VARIANT_ID",
        ).values_list(
            "TGVS_VARIANT_ID", "TGVS_ROUTE_ID", "TGVS_ROUTE_CODE", "TGVS_GEOMETRY",
            "TGVS_ORIGIN_NAME", "TGVS_DESTINATION_NAME",
        )
        managed_inventory = {variant_id: tuple(fields) for variant_id, *fields in rows}
        source_key = artifact_source_key(index, index_hash)
        if artifact_import_key(source_key, _inventory_fingerprint(managed_inventory)) != import_key:
            raise ValueError("Artifact source and mapped identities do not match the sealed import key.")
        self.geometries = {variant_id: fields[2] for variant_id, fields in managed_inventory.items()}
        self.codes = {variant_id: fields[1] for variant_id, fields in managed_inventory.items()}
        self.reader = ManagedDevelopmentConnectionIndex(
            index=index,
            route_geometries=self.geometries,
            route_codes=self.codes,
        )
        if self.reader.uncovered_variant_ids:
            raise ValueError("The sealed import has directions outside the verified artifact.")
        self.source_revision_id = source_revision_id
        self.artifact_fingerprint = artifact_fingerprint

    def register_logical_ids(self):
        """Anchor native budget accounting to the verified artifact's original logical IDs."""
        register_artifact_logical_ids(self.reader.managed_to_graph)

    def verify_pair(
        self,
        first_variant_id,
        second_variant_id,
    ) -> PairReplay:
        """Check one successful source pair and replay any true canonical ID reversal."""
        pair = tuple(sorted((first_variant_id, second_variant_id)))
        membership = TransferGraphRevisionPair.objects.select_related("TGPR_ID").get(
            TGRV_ID_id=self.source_revision_id,
            TGMP_LOW__TGVS_VARIANT_ID=pair[0],
            TGMP_HIGH__TGVS_VARIANT_ID=pair[1],
        )
        result = membership.TGPR_ID
        if result.TGPR_STATE not in FINAL_PAIR_STATES or result.TGPR_DISCOVERY_FINGERPRINT != self.artifact_fingerprint:
            raise ValidationError("The source pair has no complete result under the artifact profile.")
        blocks = (self.reader.block(*pair), self.reader.block(*pair[::-1]))
        if any(block.length > ARTIFACT_BYTES for block in blocks):
            raise ValueError("Source pair is too large for bounded compatibility verification.")
        expected = tuple((block.count, block.length, block.sha256) for block in blocks)
        if tuple(block.length for block in blocks) != (
            membership.TGMP_ARTIFACT_FORWARD_BYTES, membership.TGMP_ARTIFACT_REVERSE_BYTES,
        ):
            raise ValueError("Source membership costs do not match the authenticated artifact.")
        logical_ids = {variant_id: self.reader.managed_to_graph[variant_id] for variant_id in pair}

        def artifact_records():
            """Authenticate both original directed blocks and stream their typed records."""
            yield from self.reader.connections(*pair)
            yield from self.reader.connections(*pair[::-1])

        def database_records():
            """Stream the exact historical rows in their original order within each direction."""
            directions = dict(result.directions.values_list("TGDR_REVERSED", "TGDR_ID"))
            for reverse, direction in ((False, pair), (True, pair[::-1])):
                with closing(ordered_connections(directions[reverse]).iterator(chunk_size=1000)) as rows:
                    for row in rows:
                        yield stored_connection(row, *direction)

        if _block_signatures(artifact_records(), pair, logical_ids) != expected:
            raise ValueError("Source pair does not round-trip the original logical wire records.")
        if _block_signatures(database_records(), pair, logical_ids) != expected:
            raise ValueError("Stored historical rows differ from the authenticated source pair.")

        fingerprint = discovery_fingerprint(logical_byte_budget=True)
        native = build_complete_pair(
            route_geometries={key: self.geometries[key] for key in pair},
            route_codes={key: self.codes[key] for key in pair},
            pair=pair,
        )
        native_signature = _block_signatures(native.connections, pair, logical_ids)
        artifact_order_progress = None
        artifact_order_matches_native = None
        reason = None
        if native_signature != expected:
            reason = "Native replay differs from the authenticated artifact directions."
        if logical_ids[pair[0]] > logical_ids[pair[1]]:
            try:
                legacy = build_complete_pair(
                    route_geometries={logical_ids[key]: self.geometries[key] for key in pair},
                    route_codes={logical_ids[key]: self.codes[key] for key in pair},
                    pair=tuple(sorted(logical_ids.values())),
                )
            except (ValidationError, ValueError, OperationalError):
                reason = "The secondary artifact-order replay did not complete."
            else:
                artifact_order_progress = legacy.progress
                managed_ids = {logical_value: managed_id for managed_id, logical_value in logical_ids.items()}
                remapped = (
                    replace(
                        link,
                        from_variant_id=managed_ids[link.from_variant_id],
                        to_variant_id=managed_ids[link.to_variant_id],
                    )
                    for link in legacy.connections
                )
                artifact_order_matches_native = _block_signatures(remapped, pair, logical_ids) == native_signature
                if not artifact_order_matches_native:
                    reason = "Reversing the canonical endpoint order changes directed connection output."
        if discovery_fingerprint(logical_byte_budget=True) != fingerprint:
            raise ValueError("Native discovery assumptions changed during pair verification.")
        return PairReplay(
            membership_id=membership.pk,
            native_fingerprint=fingerprint,
            logical_ids=(logical_ids[pair[0]], logical_ids[pair[1]]),
            record_sha256=digest(expected),
            counts=(blocks[0].count, blocks[1].count),
            endpoint_fingerprints=(result.TGPR_LOW_FINGERPRINT, result.TGPR_HIGH_FINGERPRINT),
            native_result=native,
            native_progress=native.progress,
            artifact_order_progress=artifact_order_progress,
            artifact_order_matches_native=artifact_order_matches_native,
            reason=reason,
        )

    def certify_pair(
        self,
        first_variant_id,
        second_variant_id,
    ):
        """Persist an explicit pair-scoped receipt only after exact replay verification."""
        proof, receipt = self.verify_and_record_pair(first_variant_id, second_variant_id)
        if receipt is None:
            raise ValidationError(proof.reason)
        return receipt

    def verify_and_record_pair(
        self,
        first_variant_id,
        second_variant_id,
    ):
        """Return verified evidence or the complete native replay for an incompatible pair."""
        proof = self.verify_pair(first_variant_id, second_variant_id)
        if not proof.eligible:
            return proof, None
        return proof, self._record_verified_pair(proof)

    def _record_verified_pair(self, proof: PairReplay):
        """Record exact replay evidence already produced for this source and native profile."""
        if (
            proof.native_fingerprint != discovery_fingerprint(logical_byte_budget=True)
            or not TransferGraphRevisionPair.objects.filter(
                pk=proof.membership_id, TGRV_ID_id=self.source_revision_id,
            ).exists()
        ):
            raise ValidationError("Compatibility proof belongs to a different source or native profile.")
        fields = {
            "TGPC_LOW_LOGICAL_ID": proof.logical_ids[0],
            "TGPC_HIGH_LOGICAL_ID": proof.logical_ids[1],
            "TGPC_RECORD_SHA256": proof.record_sha256,
        }
        with transaction.atomic():
            receipt, _ = TransferGraphPairCompatibility.objects.get_or_create(
                TGPC_SOURCE_id=proof.membership_id,
                TGPC_NATIVE_FINGERPRINT=proof.native_fingerprint,
                defaults=fields,
            )
            if any(getattr(receipt, name) != value for name, value in fields.items()):
                raise ValidationError("An existing compatibility receipt differs from the replay.")
        return receipt
