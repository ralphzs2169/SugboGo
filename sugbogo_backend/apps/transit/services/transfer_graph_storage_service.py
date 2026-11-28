"""Validate and persist graph input snapshots and individual pair results."""

import hashlib
import json
import math
import sys
from collections.abc import Iterable
from itertools import batched
from pathlib import Path

from django.contrib.gis.geos.libgeos import geos_version
from django.db import connection, transaction
from django.utils import timezone
from rest_framework.exceptions import NotFound, ValidationError

from apps.transit.services import (
    coordinate_route_matching_service,
    development_connection_graph_service,
    route_connection_pair_builder,
    route_connection_service,
    transfer_graph_logical_budget,
)
from apps.transit.services.development_connection_graph_service import connection_record, digest
from apps.transit.services.route_connection_service import (
    MAXIMUM_PROVISIONAL_TRANSFER_DISTANCE_METERS,
    RouteConnection,
    TransferValidationStatus,
    iter_eligible_route_pairs,
)
from apps.transit.services.transit_spatial_validation_service import TransitSpatialValidationService
from apps.transit.services.transfer_graph_logical_budget import (
    LOGICAL_BYTE_VERSION,
    assign_logical_id,
    logical_connection_line,
    logical_ids_for_pair,
)
from apps.transit.transfer_graph_models import (
    TransferGraphConnection,
    TransferGraphDirection,
    TransferGraphPairResult,
    TransferGraphRevision,
    TransferGraphRevisionPair,
    TransferGraphRouteSnapshot,
)

DISCOVERY_STORAGE_VERSION = 1
CONNECTION_INSERT_BATCH_SIZE = 1_000
FINAL_PAIR_STATES = (
    TransferGraphPairResult.State.COMPLETED,
    TransferGraphPairResult.State.EMPTY,
)


def discovery_fingerprint(*, logical_byte_budget=False):
    """Bind stored pair results to the current builder, settings and spatial runtime."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT PostGIS_Full_Version(), current_setting('server_version_num')")
        spatial_version, database_version = cursor.fetchone()

    sources = (
        route_connection_service,
        coordinate_route_matching_service,
        route_connection_pair_builder,
    )
    profile = {
        "version": DISCOVERY_STORAGE_VERSION,
        "sources": {
            module.__name__: hashlib.sha256(Path(module.__file__).read_bytes()).hexdigest()
            for module in sources
        },
        "postgis": spatial_version,
        "postgresql": database_version,
        "geos": geos_version().decode(),
        "maximum_transfer_distance_meters": route_connection_service.MAXIMUM_PROVISIONAL_TRANSFER_DISTANCE_METERS,
        "connection_area_meters": route_connection_service.CONNECTION_AREA_METERS,
        "maximum_candidates_per_area": route_connection_service.MAXIMUM_CANDIDATES_PER_AREA,
    }
    if logical_byte_budget:
        defaults = route_connection_service.RouteConnectionService.discover.__kwdefaults__
        profile["native_logical_byte_version"] = LOGICAL_BYTE_VERSION
        profile["python"] = [sys.implementation.name, list(sys.version_info[:3])]
        for module in (development_connection_graph_service, transfer_graph_logical_budget):
            profile["sources"][module.__name__] = hashlib.sha256(Path(module.__file__).read_bytes()).hexdigest()
        profile["discovery_parameters"] = {
            name: defaults[name]
            for name in (
                "maximum_transfer_distance_meters",
                "connection_area_meters",
                "maximum_candidates_per_area",
                "maximum_segment_pairs",
                "maximum_broad_phase_work",
            )
        }
        profile["pair_limits"] = {
            name: getattr(route_connection_pair_builder, name)
            for name in (
                "PAIR_EXACT_CHECKS",
                "PAIR_GENERATED_POSITIONS",
                "PAIR_RETAINED_CONNECTIONS",
                "PAIR_PYTHON_BYTES",
                "PAIR_SECONDS",
            )
        }
    return digest(profile)


def geometry_fingerprint(
    geometry,
    route_code,
):
    """Match the itinerary fingerprint for ordered WGS84 geometry and route code."""
    return ordered_geometry_fingerprint(geometry.hexewkb.decode(), route_code)


def ordered_geometry_fingerprint(
    geometry_hex,
    route_code,
):
    """Fingerprint a canonical ordered EWKB value without reconstructing its geometry."""
    return digest([geometry_hex, route_code])


def validate_connection(
    link,
    source_geometry,
    target_geometry,
):
    """Require forward fractions, finite distance, supported evidence and aligned points."""
    if (
        not 0 < link.alighting_position.fraction <= 1
        or not 0 <= link.boarding_position.fraction < 1
        or not math.isfinite(link.straight_line_distance_meters)
        or not 0 <= link.straight_line_distance_meters <= MAXIMUM_PROVISIONAL_TRANSFER_DISTANCE_METERS
        or not isinstance(link.validation_status, TransferValidationStatus)
    ):
        raise ValidationError("Invalid directed transfer connection.")

    for position, geometry in (
        (link.alighting_position, source_geometry),
        (link.boarding_position, target_geometry),
    ):
        TransitSpatialValidationService.validate_point(position.point)
        if (
            position.point.hasz
            or not geometry.interpolate_normalized(position.fraction).equals_exact(
                position.point,
                tolerance=1e-8,
            )
        ):
            raise ValidationError("Transfer point disagrees with its ordered route position.")


def eligible_pair_snapshots(
    revision,
    first_variant_id,
    second_variant_id,
):
    """Resolve the two immutable endpoints in canonical managed-ID order."""
    snapshots = list(revision.route_snapshots.filter(
        TGVS_VARIANT_ID__in=(first_variant_id, second_variant_id),
    ).order_by("TGVS_VARIANT_ID"))
    geometries = {
        snapshot.TGVS_VARIANT_ID: snapshot.TGVS_GEOMETRY
        for snapshot in snapshots
    }
    codes = {
        snapshot.TGVS_VARIANT_ID: snapshot.TGVS_ROUTE_CODE
        for snapshot in snapshots
    }
    if next(iter_eligible_route_pairs(geometries, codes), None) is None:
        raise ValidationError("The revision does not have an eligible pair for those variants.")
    return snapshots


def pair_result_identity(
    revision,
    low,
    high,
):
    """Describe one canonical calculation without creating or linking a result."""
    return {
        "TGPR_LOW_VARIANT_ID": low.TGVS_VARIANT_ID,
        "TGPR_HIGH_VARIANT_ID": high.TGVS_VARIANT_ID,
        "TGPR_LOW_FINGERPRINT": low.TGVS_GEOMETRY_FINGERPRINT,
        "TGPR_HIGH_FINGERPRINT": high.TGVS_GEOMETRY_FINGERPRINT,
        "TGPR_DISCOVERY_FINGERPRINT": revision.TGRV_DISCOVERY_FINGERPRINT,
    }


def reset_unfinished_pair(result):
    """Clear unfinished staging rows under the caller's pair lock before retrying."""
    if result.TGPR_STATE in FINAL_PAIR_STATES:
        raise ValidationError("A successful pair result cannot be reset.")
    if result.directions.exists():
        TransferGraphConnection.objects.filter(TGDR_ID__TGPR_ID=result).delete()
        result.directions.all().delete()
    if result.TGPR_STATE != TransferGraphPairResult.State.PENDING:
        result.TGPR_STATE = TransferGraphPairResult.State.PENDING
        result.save(update_fields=["TGPR_STATE", "TGPR_UPDATED_AT"])


class TransferGraphStorageService:
    """Persist independent graph revisions without publishing them to routing."""

    @staticmethod
    def create_revision(*, logical_byte_budget=False):
        """Start an inactive revision using the current discovery fingerprint."""
        values = {"TGRV_DISCOVERY_FINGERPRINT": discovery_fingerprint(logical_byte_budget=logical_byte_budget)}
        if logical_byte_budget:
            values["TGRV_LOGICAL_BYTE_VERSION"] = LOGICAL_BYTE_VERSION
        return TransferGraphRevision.objects.create(**values)

    @staticmethod
    @transaction.atomic
    def add_snapshot(
        *,
        revision_id,
        variant_id,
        route_id,
        route_code,
        geometry,
        origin_name,
        destination_name,
    ):
        """Record immutable route inputs from either Admin or a prepared import."""
        TransitSpatialValidationService.validate_geometry(geometry)
        byte_version = TransferGraphRevision.objects.values_list(
            "TGRV_LOGICAL_BYTE_VERSION", flat=True,
        ).get(pk=revision_id)
        if byte_version == LOGICAL_BYTE_VERSION:
            assign_logical_id(variant_id)
        fields = {
            "TGVS_ROUTE_ID": route_id,
            "TGVS_ROUTE_CODE": route_code,
            "TGVS_ORIGIN_NAME": origin_name,
            "TGVS_DESTINATION_NAME": destination_name,
            "TGVS_GEOMETRY_FINGERPRINT": geometry_fingerprint(geometry, route_code),
        }
        snapshot, _ = TransferGraphRouteSnapshot.objects.get_or_create(
            TGRV_ID_id=revision_id,
            TGVS_VARIANT_ID=variant_id,
            defaults={**fields, "TGVS_GEOMETRY": geometry},
        )
        if any(getattr(snapshot, field) != value for field, value in fields.items()):
            raise ValidationError("The variant already has different inputs in this revision.")
        return snapshot

    @staticmethod
    @transaction.atomic
    def link_pair(
        *,
        revision_id,
        first_variant_id,
        second_variant_id,
        artifact_byte_costs: tuple[int, int] | None = None,
        compatible_result: TransferGraphPairResult | None = None,
    ):
        """Attach one eligible canonical pair and reuse matching computation inputs."""
        try:
            revision = TransferGraphRevision.objects.get(pk=revision_id)
        except TransferGraphRevision.DoesNotExist as error:
            raise NotFound("Transfer graph revision was not found.") from error

        low, high = eligible_pair_snapshots(revision, first_variant_id, second_variant_id)
        if compatible_result is None:
            result, _ = TransferGraphPairResult.objects.get_or_create(**pair_result_identity(revision, low, high))
        else:
            if revision.TGRV_LOGICAL_BYTE_VERSION != LOGICAL_BYTE_VERSION:
                raise ValidationError("Cross-profile reuse requires a versioned logical budget.")
            result = compatible_result
        forward_bytes, reverse_bytes = artifact_byte_costs or (None, None)
        membership, _ = TransferGraphRevisionPair.objects.get_or_create(
            TGRV_ID=revision,
            TGMP_LOW=low,
            TGMP_HIGH=high,
            defaults={
                "TGPR_ID": result,
                "TGMP_ARTIFACT_FORWARD_BYTES": forward_bytes,
                "TGMP_ARTIFACT_REVERSE_BYTES": reverse_bytes,
            },
        )
        if (
            membership.TGPR_ID_id != result.pk
            or membership.TGMP_ARTIFACT_FORWARD_BYTES != forward_bytes
            or membership.TGMP_ARTIFACT_REVERSE_BYTES != reverse_bytes
        ):
            raise ValidationError("The revision already links this pair to different inputs.")
        return membership

    @staticmethod
    @transaction.atomic
    def complete_pair(
        *,
        membership_id: int,
        computation_fingerprint: str,
        connections: Iterable[RouteConnection],
    ) -> TransferGraphPairResult:
        """Store a successful calculation atomically, consuming at most one batch of edges at a time."""
        try:
            membership = TransferGraphRevisionPair.objects.select_related(
                "TGRV_ID",
                "TGMP_LOW",
                "TGMP_HIGH",
            ).get(pk=membership_id)
        except TransferGraphRevisionPair.DoesNotExist as error:
            raise NotFound("Transfer graph pair membership was not found.") from error
        result = TransferGraphPairResult.objects.select_for_update().get(pk=membership.TGPR_ID_id)
        if result.TGPR_DISCOVERY_FINGERPRINT != computation_fingerprint:
            raise ValidationError("The calculation used a different discovery fingerprint.")
        if result.TGPR_STATE not in (
            TransferGraphPairResult.State.PENDING,
            TransferGraphPairResult.State.PROCESSING,
        ):
            raise ValidationError("The pair is not awaiting a successful calculation.")

        low = membership.TGMP_LOW
        high = membership.TGMP_HIGH
        logical_ids = None
        if membership.TGRV_ID.TGRV_LOGICAL_BYTE_VERSION == LOGICAL_BYTE_VERSION:
            logical_ids = logical_ids_for_pair((low.TGVS_VARIANT_ID, high.TGVS_VARIANT_ID))
        directions = {}
        for reverse, source, target in ((False, low, high), (True, high, low)):
            summary = TransferGraphDirection.objects.create(
                TGPR_ID=result,
                TGDR_REVERSED=reverse,
            )
            directions[(source.TGVS_VARIANT_ID, target.TGVS_VARIANT_ID)] = (
                summary,
                source.TGVS_GEOMETRY,
                target.TGVS_GEOMETRY,
            )
        for batch in batched(connections, CONNECTION_INSERT_BATCH_SIZE):
            rows = []
            for link in batch:
                pair = (link.from_variant_id, link.to_variant_id)
                if pair not in directions:
                    raise ValidationError("Transfer connection does not belong to this route pair.")
                summary, source_geometry, target_geometry = directions[pair]
                validate_connection(link, source_geometry, target_geometry)
                summary.TGDR_CONNECTION_COUNT += 1
                # Charge the full logical JSONL block, as the file reader does before filtering.
                if logical_ids is None:
                    encoded = json.dumps(connection_record(link), separators=(",", ":"), allow_nan=False)
                    summary.TGDR_BYTE_COUNT += len(encoded.encode()) + 1
                else:
                    summary.TGDR_BYTE_COUNT += len(logical_connection_line(link, logical_ids))
                rows.append(TransferGraphConnection(
                    TGDR_ID=summary,
                    TGCO_ALIGHT_FRACTION=link.alighting_position.fraction,
                    TGCO_BOARD_FRACTION=link.boarding_position.fraction,
                    TGCO_ALIGHT_POINT=link.alighting_position.point,
                    TGCO_BOARD_POINT=link.boarding_position.point,
                    TGCO_DISTANCE_METERS=link.straight_line_distance_meters,
                    TGCO_VALIDATION_STATUS=link.validation_status.value,
                ))
            TransferGraphConnection.objects.bulk_create(rows)

        summaries = [summary for summary, _, _ in directions.values()]
        if logical_ids is not None and [summary.TGDR_BYTE_COUNT for summary in summaries] != [
            membership.TGMP_ARTIFACT_FORWARD_BYTES,
            membership.TGMP_ARTIFACT_REVERSE_BYTES,
        ]:
            raise ValidationError("Native logical costs do not match the complete directed blocks.")
        TransferGraphDirection.objects.bulk_update(
            summaries,
            ["TGDR_CONNECTION_COUNT", "TGDR_BYTE_COUNT"],
        )
        if any(summary.TGDR_CONNECTION_COUNT for summary in summaries):
            result.TGPR_STATE = TransferGraphPairResult.State.COMPLETED
        else:
            result.TGPR_STATE = TransferGraphPairResult.State.EMPTY
        result.save(update_fields=["TGPR_STATE", "TGPR_UPDATED_AT"])
        return result

    @staticmethod
    @transaction.atomic
    def seal_revision(revision_id):
        """Validate every eligible pair and freeze the revision for a future publication."""
        try:
            revision = TransferGraphRevision.objects.select_for_update().get(pk=revision_id)
        except TransferGraphRevision.DoesNotExist as error:
            raise NotFound("Transfer graph revision was not found.") from error
        if revision.TGRV_STATE == TransferGraphRevision.State.SEALED:
            return revision
        if revision.TGRV_STATE != TransferGraphRevision.State.BUILDING:
            raise ValidationError("Only a building revision can be sealed.")
        TransferGraphStorageService.validate_revision_memberships(revision)
        revision.TGRV_STATE = TransferGraphRevision.State.SEALED
        revision.TGRV_SEALED_AT = timezone.now()
        revision.save(update_fields=["TGRV_STATE", "TGRV_SEALED_AT"])
        return revision

    @staticmethod
    def validate_revision_memberships(revision):
        """Check exact snapshot fingerprints and complete eligible pair membership."""
        geometries = {}
        codes = {}
        for snapshot in revision.route_snapshots.all():
            geometry = snapshot.TGVS_GEOMETRY
            code = snapshot.TGVS_ROUTE_CODE
            TransitSpatialValidationService.validate_geometry(geometry)
            if snapshot.TGVS_GEOMETRY_FINGERPRINT != geometry_fingerprint(geometry, code):
                raise ValidationError("Route snapshot fingerprint does not match its inputs.")
            geometries[snapshot.TGVS_VARIANT_ID] = geometry
            codes[snapshot.TGVS_VARIANT_ID] = code

        expected = set(iter_eligible_route_pairs(geometries, codes))
        complete = set(revision.pair_memberships.filter(
            TGPR_ID__TGPR_STATE__in=FINAL_PAIR_STATES,
        ).values_list(
            "TGMP_LOW__TGVS_VARIANT_ID",
            "TGMP_HIGH__TGVS_VARIANT_ID",
        ))
        if complete != expected or revision.pair_memberships.count() != len(expected):
            raise ValidationError("The revision needs successful results for exactly its eligible pairs.")
