"""Bind authorized Admin transit requests to durable graph publication jobs."""

from dataclasses import dataclass
from uuid import UUID

from rest_framework.exceptions import APIException, PermissionDenied, ValidationError

from apps.transit.services import transfer_graph_publication_service as publications
from apps.transit.services.development_connection_graph_service import digest
from apps.transit.services.staged_transit_network import lock_transit_writes
from apps.transit.transfer_graph_models import TransferGraphPublication


class TransitBaseChanged(APIException):
    """Require the editor to reload before applying changes to a new network."""

    status_code = 409
    default_code = "transit_base_changed"
    default_detail = "The published transit network changed. Reload it before submitting again."


class TransitPublicationOutstanding(APIException):
    """Reject a different write while an accepted job owns the network."""

    status_code = 409
    default_code = "transit_publication_outstanding"
    default_detail = "A transit publication is already outstanding."


class TransitIdempotencyConflict(APIException):
    """Protect an accepted request from reuse of its idempotency key."""

    status_code = 409
    default_code = "transit_idempotency_conflict"
    default_detail = "This idempotency key has already been used for a different request."


@dataclass(frozen=True)
class AdminTransitRequest:
    """Carry a validated request identity and the revision being edited."""

    expected_base_id: int
    reference: str
    request_hash: str

    @classmethod
    def from_request(
        cls,
        request,
    ):
        """Validate revision and retry headers for an already authenticated Admin request."""
        revision = request.headers.get("X-Transit-Base-Revision", "")
        if not revision.isascii() or not revision.isdigit() or len(revision) > 19:
            raise ValidationError({"X-Transit-Base-Revision": "Supply the active revision ID."})
        base_id = int(revision)
        if not 0 < base_id <= 9_223_372_036_854_775_807:
            raise ValidationError({"X-Transit-Base-Revision": "Supply the active revision ID."})
        try:
            key = UUID(request.headers.get("Idempotency-Key", ""))
        except (ValueError, TypeError) as error:
            raise ValidationError({"Idempotency-Key": "Supply a UUID for this mutation."}) from error
        payload = request.data
        if hasattr(payload, "lists"):
            payload = dict(payload.lists())
        try:
            request_hash = digest([request.method, request.path, payload])
        except (TypeError, ValueError) as error:
            raise ValidationError("Supply finite transit mutation data.") from error
        return cls(base_id, f"{request.user.pk}:{key}", request_hash)

    def lock_and_find(self):
        """Serialize replay detection, stale-base checks, and the rest of Admin validation."""
        lock_transit_writes()
        previous = TransferGraphPublication.objects.filter(
            TGPU_SOURCE__kind="admin",
            TGPU_SOURCE__reference=self.reference,
        ).first()
        if previous is not None:
            if (
                previous.TGPU_BASE_id != self.expected_base_id
                or previous.TGPU_SOURCE.get("request_sha256") != self.request_hash
            ):
                raise TransitIdempotencyConflict()
            return publications.status(previous.pk)
        try:
            pointer = publications.locked_pointer()
        except publications.StaleGraphJob as error:
            raise TransitBaseChanged() from error
        if pointer.TGRV_ID_id != self.expected_base_id:
            raise TransitBaseChanged()
        if TransferGraphPublication.objects.filter(TGPU_STATE__in=publications.OPEN_STATES).exists():
            raise TransitPublicationOutstanding()
        return None

    def stage(
        self,
        name,
        row,
    ):
        """Translate one already validated Admin mutation to the shared batch interface."""
        return publications.submit(
            expected_base_id=self.expected_base_id,
            mutations={name: [row]},
            source={
                "kind": "admin",
                "reference": self.reference,
                "request_sha256": self.request_hash,
            },
        )


def require_publication_context(publication):
    """Prevent internal callers from taking a synchronous Admin write path while enabled."""
    if publications.publication_enabled() and not isinstance(publication, AdminTransitRequest):
        raise PermissionDenied("Use an authorized staged transit request while graph publication is enabled.")
