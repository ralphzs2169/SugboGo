"""Assign stable logical directions and account for the legacy JSONL read budget."""

import json

from django.db import connection, transaction
from django.db.models import Max
from rest_framework.exceptions import ValidationError

from apps.transit.services.development_connection_graph_service import connection_record
from apps.transit.transfer_graph_models import TransferGraphLogicalDirection

LOGICAL_BYTE_VERSION = 1
LOGICAL_ID_LOCK = 620261027


def _lock_logical_ids():
    """Serialize bootstrapping and allocation of immutable logical directions."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s)", [LOGICAL_ID_LOCK])


@transaction.atomic
def register_artifact_logical_ids(managed_to_logical):
    """Reserve verified legacy direction IDs without renumbering any existing mapping."""
    _lock_logical_ids()
    if len(set(managed_to_logical.values())) != len(managed_to_logical):
        raise ValidationError("Artifact directions must map to distinct logical IDs.")
    for variant_id, logical_id in sorted(managed_to_logical.items()):
        if (
            TransferGraphLogicalDirection.objects.filter(pk=logical_id).exclude(TGLD_VARIANT_ID=variant_id).exists()
            or TransferGraphLogicalDirection.objects.filter(TGLD_VARIANT_ID=variant_id).exclude(pk=logical_id).exists()
        ):
            raise ValidationError("Artifact logical direction collides with an existing mapping.")
        TransferGraphLogicalDirection.objects.get_or_create(
            TGLD_ID=logical_id,
            TGLD_VARIANT_ID=variant_id,
        )


@transaction.atomic
def assign_logical_id(variant_id):
    """Return the existing logical direction or append one without recycling IDs."""
    _lock_logical_ids()
    existing = TransferGraphLogicalDirection.objects.filter(TGLD_VARIANT_ID=variant_id).first()
    if existing is not None:
        return existing.pk
    latest = TransferGraphLogicalDirection.objects.aggregate(latest=Max("TGLD_ID"))["latest"]
    allocation = TransferGraphLogicalDirection.objects.create(
        TGLD_ID=(latest or 0) + 1,
        TGLD_VARIANT_ID=variant_id,
    )
    return allocation.pk


def logical_ids_for_pair(pair):
    """Require persistent logical identities for both managed endpoints."""
    logical_ids = dict(TransferGraphLogicalDirection.objects.filter(
        TGLD_VARIANT_ID__in=pair,
    ).values_list("TGLD_VARIANT_ID", "TGLD_ID"))
    if logical_ids.keys() != set(pair):
        raise ValidationError("Both variants require persistent logical direction IDs.")
    return logical_ids


def logical_connection_line(
    link,
    logical_ids,
):
    """Encode one typed record in the legacy wire format with stable logical IDs."""
    record = connection_record(link)
    record[0] = logical_ids[link.from_variant_id]
    record[1] = logical_ids[link.to_variant_id]
    return (json.dumps(record, separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")


def logical_pair_costs(
    connections,
    pair,
    logical_ids,
):
    """Return full block byte costs in ascending managed-ID direction order."""
    forward_bytes = 0
    reverse_bytes = 0
    for link in connections:
        direction = (link.from_variant_id, link.to_variant_id)
        if direction == pair:
            forward_bytes += len(logical_connection_line(link, logical_ids))
        elif direction == pair[::-1]:
            reverse_bytes += len(logical_connection_line(link, logical_ids))
        else:
            raise ValidationError("Connection does not belong to the native pair.")
    return forward_bytes, reverse_bytes
