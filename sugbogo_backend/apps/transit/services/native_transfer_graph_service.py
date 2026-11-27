"""Store individual native results under the versioned logical read budget."""

from django.db import connection, transaction
from rest_framework.exceptions import ValidationError

from apps.transit.services.route_connection_pair_builder import build_route_connection_pair
from apps.transit.services.transfer_graph_logical_budget import (
    LOGICAL_BYTE_VERSION,
    logical_ids_for_pair,
    logical_pair_costs,
)
from apps.transit.services.transfer_graph_storage_service import (
    FINAL_PAIR_STATES,
    TransferGraphStorageService,
    discovery_fingerprint,
    eligible_pair_snapshots,
    pair_result_identity,
)
from apps.transit.transfer_graph_models import (
    TransferGraphPairCompatibility,
    TransferGraphPairResult,
    TransferGraphRevision,
)


def build_complete_pair(
    *,
    route_geometries,
    route_codes,
    pair,
):
    """Run the existing bounded builder and reject partial or ineligible output."""
    if connection.in_atomic_block:
        raise ValidationError("Bounded pair calculation requires its own read-only transaction.")
    result = build_route_connection_pair(
        route_geometries=route_geometries,
        route_codes=route_codes,
        variant_pair=pair,
    )
    if (
        result.progress.stop_reason is not None
        or result.progress.route_pair_candidates != 1
        or result.progress.retained_connections != len(result.connections)
    ):
        raise ValidationError("Pair calculation did not produce a complete eligible result.")
    return result


def _native_draft(revision_id):
    """Require a building revision that targets the current native runtime and budget."""
    revision = TransferGraphRevision.objects.get(pk=revision_id)
    if (
        revision.TGRV_STATE != TransferGraphRevision.State.BUILDING
        or revision.TGRV_LOGICAL_BYTE_VERSION != LOGICAL_BYTE_VERSION
        or revision.TGRV_DISCOVERY_FINGERPRINT != discovery_fingerprint(logical_byte_budget=True)
    ):
        raise ValidationError("Expected a draft for the current versioned native graph profile.")
    return revision


class NativeTransferGraphService:
    """Attach individual native or certified historical pairs to inactive drafts."""

    @staticmethod
    def store_pair(
        *,
        revision_id,
        first_variant_id,
        second_variant_id,
    ):
        """Reuse an exact native result or compute and persist just this bounded pair."""
        revision = _native_draft(revision_id)
        low, high = eligible_pair_snapshots(revision, first_variant_id, second_variant_id)
        pair = (low.TGVS_VARIANT_ID, high.TGVS_VARIANT_ID)
        identity = pair_result_identity(revision, low, high)
        result = TransferGraphPairResult.objects.filter(**identity).first()
        calculation = None
        if result is None or result.TGPR_STATE not in FINAL_PAIR_STATES:
            calculation = build_complete_pair(
                route_geometries={pair[0]: low.TGVS_GEOMETRY, pair[1]: high.TGVS_GEOMETRY},
                route_codes={pair[0]: low.TGVS_ROUTE_CODE, pair[1]: high.TGVS_ROUTE_CODE},
                pair=pair,
            )
            if discovery_fingerprint(logical_byte_budget=True) != revision.TGRV_DISCOVERY_FINGERPRINT:
                raise ValidationError("Native discovery assumptions changed during calculation.")
        with transaction.atomic():
            result, _ = TransferGraphPairResult.objects.get_or_create(**identity)
            result = TransferGraphPairResult.objects.select_for_update().get(pk=result.pk)
            if result.TGPR_STATE in FINAL_PAIR_STATES:
                summaries = dict(result.directions.values_list("TGDR_REVERSED", "TGDR_BYTE_COUNT"))
                costs = (summaries[False], summaries[True])
            else:
                costs = logical_pair_costs(calculation.connections, pair, logical_ids_for_pair(pair))
            membership = TransferGraphStorageService.link_pair(
                revision_id=revision.pk,
                first_variant_id=pair[0],
                second_variant_id=pair[1],
                artifact_byte_costs=costs,
            )
            if result.TGPR_STATE not in FINAL_PAIR_STATES:
                TransferGraphStorageService.complete_pair(
                    membership_id=membership.pk,
                    computation_fingerprint=revision.TGRV_DISCOVERY_FINGERPRINT,
                    connections=calculation.connections,
                )
        return membership

    @staticmethod
    @transaction.atomic
    def link_verified_artifact_pair(
        *,
        revision_id,
        receipt_id,
    ):
        """Share the immutable imported result and its authenticated directed byte costs."""
        revision = _native_draft(revision_id)
        receipt = TransferGraphPairCompatibility.objects.select_related(
            "TGPC_SOURCE__TGPR_ID",
            "TGPC_SOURCE__TGMP_LOW",
            "TGPC_SOURCE__TGMP_HIGH",
        ).get(pk=receipt_id)
        if receipt.TGPC_NATIVE_FINGERPRINT != revision.TGRV_DISCOVERY_FINGERPRINT:
            raise ValidationError("The pair has no compatibility proof for this discovery profile.")
        source = receipt.TGPC_SOURCE
        result = source.TGPR_ID
        current = eligible_pair_snapshots(revision, result.TGPR_LOW_VARIANT_ID, result.TGPR_HIGH_VARIANT_ID)
        for target, historical in zip(current, (source.TGMP_LOW, source.TGMP_HIGH), strict=True):
            if (
                target.TGVS_GEOMETRY_FINGERPRINT != historical.TGVS_GEOMETRY_FINGERPRINT
                or target.TGVS_ROUTE_CODE != historical.TGVS_ROUTE_CODE
                or target.TGVS_GEOMETRY.hexewkb != historical.TGVS_GEOMETRY.hexewkb
            ):
                raise ValidationError("Verified pair route inputs differ from the target revision.")
        return TransferGraphStorageService.link_pair(
            revision_id=revision.pk,
            first_variant_id=result.TGPR_LOW_VARIANT_ID,
            second_variant_id=result.TGPR_HIGH_VARIANT_ID,
            artifact_byte_costs=(source.TGMP_ARTIFACT_FORWARD_BYTES, source.TGMP_ARTIFACT_REVERSE_BYTES),
            compatible_result=result,
        )
