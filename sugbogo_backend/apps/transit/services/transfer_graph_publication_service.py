"""Stage validated network changes and commit them with the singleton graph pointer."""

from django.conf import settings
from django.db import connection, transaction
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError

from apps.transit.services.development_connection_graph_service import digest
from apps.transit.services.postgresql_connection_graph_reader import PostgreSQLConnectionGraphReader
from apps.transit.services.staged_transit_network import (
    apply_network_delta,
    canonical_mutations,
    current_network,
    graph_inventory,
    lock_transit_writes,
    network_delta,
    proposed_network,
)
from apps.transit.services.transfer_graph_inventory import GraphInventory
from apps.transit.services.transfer_graph_logical_budget import LOGICAL_BYTE_VERSION
from apps.transit.services.transfer_graph_storage_service import TransferGraphStorageService, discovery_fingerprint
from apps.transit.transfer_graph_models import (
    TransferGraphActiveRevision,
    TransferGraphBuild,
    TransferGraphPublication,
    TransferGraphRevision,
)


State = TransferGraphPublication.State
OPEN_STATES = (State.PENDING, State.PROCESSING, State.READY)
FAILURES = {
    "pair_failed": "A transfer pair calculation failed or exceeded its resource limit.",
    "database_unavailable": "A database operation failed. Previously published data was preserved.",
    "worker_failed": "A graph worker could not finish the batch.",
    "lease_expired": "Graph worker ownership repeatedly expired.",
    "invalid_target": "The staged network or target graph failed validation.",
    "stale_base": "The published network or a newer build superseded this request.",
    "profile_changed": "The discovery profile changed. Submit a new staging request.",
}
RETRYABLE = {"pair_failed", "database_unavailable", "worker_failed", "lease_expired"}


class LostGraphJob(Exception):
    """The worker may no longer change the job or publish its target."""


class StaleGraphJob(ValidationError):
    """The original published inputs have been superseded."""


class OutstandingGraphJob(ValidationError):
    """A distinct publication batch currently owns the network."""


class ChangedGraphProfile(ValidationError):
    """The staged runtime and the current runtime cannot share a build."""


def publication_enabled():
    """Require explicit activation of writes and protect either configured file reader."""
    return (
        settings.TRANSIT_GRAPH_PUBLICATION_ENABLED
        and not settings.EXPERIMENTAL_ITINERARY_PRODUCTION_GRAPH_ENABLED
        and not settings.EXPERIMENTAL_ITINERARY_DEVELOPMENT_GRAPH_ENABLED
    )


def _require_enabled():
    """Keep the publication interface disabled when the runtime uses a file graph."""
    if not publication_enabled():
        raise PermissionDenied("Staged transit graph publication is disabled.")


def reject_immediate_transit_write():
    """Protect the active graph from maintenance writers outside the publication lifecycle."""
    if publication_enabled():
        raise PermissionDenied(
            "This write path is unavailable while transit publication is enabled. "
            "Use Admin staging or import_approved_transit.",
        )


def database_clock():
    """Use the database clock for leases across workers on different hosts."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT clock_timestamp()")
        return cursor.fetchone()[0]


def locked_pointer():
    """Lock the authoritative singleton or reject work before a prepared base exists."""
    try:
        return TransferGraphActiveRevision.objects.select_for_update().get(pk=1)
    except TransferGraphActiveRevision.DoesNotExist as error:
        raise StaleGraphJob("A prepared published graph base is required.") from error


def owned_job(job_id, token):
    """Lock and fence a processing or ready job inside the caller's transaction."""
    job = TransferGraphPublication.objects.select_for_update().filter(pk=job_id).first()
    if (
        job is None
        or job.TGPU_STATE not in (State.PROCESSING, State.READY)
        or job.TGPU_TOKEN != token
        or job.TGPU_LEASE_UNTIL is None
        or job.TGPU_LEASE_UNTIL <= database_clock()
    ):
        raise LostGraphJob()
    return job


def status(job_id):
    """Return stable state, verified progress and a sanitized failure for trusted callers."""
    try:
        job = TransferGraphPublication.objects.get(pk=job_id)
    except TransferGraphPublication.DoesNotExist as error:
        raise NotFound("Transit graph publication could not be found.") from error
    terminal = job.TGPU_STATE not in OPEN_STATES
    changes = {}
    for name, plan in job.TGPU_MUTATIONS.items():
        changes[name] = {
            "upserted_ids": sorted(map(int, plan["write"])),
            "deleted_ids": [int(key) for key in plan["delete"]],
        }
    retryable = (
        job.TGPU_STATE == State.FAILED
        and job.TGPU_ERROR in RETRYABLE
        and TransferGraphActiveRevision.objects.filter(pk=1, TGRV_ID=job.TGPU_BASE_id).exists()
        and not TransferGraphPublication.objects.filter(TGPU_BASE=job.TGPU_BASE_id, pk__gt=job.pk).exists()
        and not TransferGraphPublication.objects.filter(TGPU_STATE__in=OPEN_STATES).exists()
        and publication_enabled()
        and discovery_fingerprint(logical_byte_budget=True) == job.TGPU_PROFILE
    )
    return {
        "id": job.pk,
        "state": job.TGPU_STATE,
        "base_revision_id": job.TGPU_BASE_id,
        "target_revision_id": job.TGPU_TARGET_id,
        "completed_pairs": job.TGPU_PAIR_DONE,
        "total_pairs": job.TGPU_PAIR_TOTAL,
        "reused_pairs": job.TGPU_PAIR_REUSED,
        "calculated_pairs": job.TGPU_PAIR_CALCULATED,
        "source": job.TGPU_SOURCE["kind"],
        "changes": changes,
        "submitted_at": job.TGPU_CREATED_AT,
        "completed_at": job.TGPU_UPDATED_AT if terminal else None,
        "failure_code": job.TGPU_ERROR or None,
        "failure": FAILURES.get(job.TGPU_ERROR),
        "retryable": retryable,
    }


@transaction.atomic
def submit(
    *,
    expected_base_id,
    mutations,
    source,
):
    """Persist an authorized caller's resolved staging request before scheduling any graph work."""
    from apps.transit.services.transfer_graph_job_service import dispatch

    _require_enabled()
    if (
        not isinstance(source, dict)
        or source.get("kind") not in ("admin", "approved_seed")
        or not isinstance(source.get("reference"), str)
        or not source["reference"].strip()
        or len(source["reference"]) > 150
        or type(expected_base_id) is not int
        or expected_base_id < 1
    ):
        raise ValidationError("Supply an expected revision and the authorized batch source reference.")
    changes = canonical_mutations(mutations)
    try:
        key = digest(["transit_publication_v1", expected_base_id, changes, source])
    except (TypeError, ValueError) as error:
        raise ValidationError("The staged request must contain finite JSON values.") from error
    lock_transit_writes()
    pointer = locked_pointer()
    previous = TransferGraphPublication.objects.filter(TGPU_KEY=key).first()
    if previous is not None:
        return status(previous.pk)
    if pointer.TGRV_ID_id != expected_base_id:
        raise StaleGraphJob("The published graph revision changed. Review the current network.")
    if TransferGraphPublication.objects.filter(TGPU_STATE__in=OPEN_STATES).exists():
        raise OutstandingGraphJob("A staged transit batch is already outstanding.")
    base = pointer.TGRV_ID
    if base.TGRV_ARTIFACT_REVISION is not None or base.TGRV_LOGICAL_BYTE_VERSION != LOGICAL_BYTE_VERSION:
        raise ValidationError("Prepare a sealed native graph baseline before staging changes.")

    before = current_network()
    if graph_inventory(before) != GraphInventory.from_revision(base):
        raise StaleGraphJob("The current transit inventory differs from the published graph.")
    target = proposed_network(before, changes)
    inventory = graph_inventory(target, validate=True)
    profile = discovery_fingerprint(logical_byte_budget=True)
    no_change = before == target and base.TGRV_DISCOVERY_FINGERPRINT == profile
    total = len(inventory.eligible_pairs())
    state = State.PENDING
    target_id = None
    if no_change:
        state = State.PUBLISHED
        target_id = base.pk
    epoch = TransferGraphBuild.objects.filter(TGBL_BASE=base).order_by("-pk").values_list("pk", flat=True).first()
    job = TransferGraphPublication.objects.create(
        TGPU_KEY=key,
        TGPU_BASE=base,
        TGPU_TARGET_id=target_id,
        TGPU_BASE_NETWORK=digest(before),
        TGPU_NETWORK=target,
        TGPU_MUTATIONS=network_delta(before, target),
        TGPU_GRAPH=inventory.fingerprint,
        TGPU_PROFILE=profile,
        TGPU_BUILD_EPOCH=epoch or 0,
        TGPU_SOURCE=source,
        TGPU_STATE=state,
        TGPU_DUE_AT=database_clock(),
        TGPU_PAIR_TOTAL=total,
        TGPU_PAIR_DONE=total if no_change else 0,
        TGPU_PAIR_REUSED=total if no_change else 0,
        TGPU_PAIR_CALCULATED=0,
    )
    if not no_change:
        transaction.on_commit(lambda: dispatch(job.pk), robust=True)
    return status(job.pk)


def _publication_target(job):
    """Recheck the immutable target, source lineage, current profile and verified read budgets."""
    target = job.TGPU_TARGET
    if (
        target is None
        or target.TGRV_STATE != TransferGraphRevision.State.SEALED
        or target.TGRV_LOGICAL_BYTE_VERSION != LOGICAL_BYTE_VERSION
        or target.TGRV_DISCOVERY_FINGERPRINT != job.TGPU_PROFILE
        or GraphInventory.from_revision(target).fingerprint != job.TGPU_GRAPH
    ):
        raise ValidationError("The target is not a compatible sealed staged graph.")
    if discovery_fingerprint(logical_byte_budget=True) != job.TGPU_PROFILE:
        raise ChangedGraphProfile()
    request = TransferGraphBuild.objects.filter(
        TGBL_BASE_id=job.TGPU_BASE_id,
        TGBL_TARGET=target,
        TGBL_INVENTORY_FINGERPRINT=job.TGPU_GRAPH,
    ).first()
    if request is None:
        raise ValidationError("The sealed revision does not belong to this staged build.")
    if TransferGraphBuild.objects.filter(TGBL_BASE_id=job.TGPU_BASE_id, pk__gt=request.pk).exists():
        raise StaleGraphJob("A newer target superseded this staged graph.")
    TransferGraphStorageService.validate_revision_memberships(target)
    PostgreSQLConnectionGraphReader(target.pk)
    return target


@transaction.atomic
def publish(job_id, token):
    """Atomically apply the revalidated transit delta, switch the pointer and finish the job."""
    _require_enabled()
    lock_transit_writes()
    pointer = locked_pointer()
    TransferGraphRevision.objects.select_for_update().get(pk=pointer.TGRV_ID_id)
    job = owned_job(job_id, token)
    if job.TGPU_STATE != State.READY:
        raise ValidationError("The staged graph is not ready for publication.")
    if pointer.TGRV_ID_id != job.TGPU_BASE_id:
        raise StaleGraphJob("The expected published graph is no longer active.")
    target = _publication_target(job)
    before = current_network()
    if digest(before) != job.TGPU_BASE_NETWORK:
        raise StaleGraphJob("Published transit changed after this batch was staged.")
    proposed = job.TGPU_NETWORK
    if (
        graph_inventory(proposed, validate=True).fingerprint != job.TGPU_GRAPH
        or network_delta(before, proposed) != job.TGPU_MUTATIONS
    ):
        raise ValidationError("The staged transit mutations and sealed graph differ.")
    apply_network_delta(before, job.TGPU_MUTATIONS)
    after = current_network()
    if after != proposed or graph_inventory(after) != GraphInventory.from_revision(target):
        raise ValidationError("The written transit inventory differs from the sealed graph.")
    owned_job(job_id, token)
    pointer.TGRV_ID = target
    pointer.save(update_fields=["TGRV_ID"])
    job.TGPU_STATE = State.PUBLISHED
    job.TGPU_TOKEN = None
    job.TGPU_LEASE_UNTIL = None
    job.TGPU_ERROR = ""
    job.save(update_fields=[
        "TGPU_STATE", "TGPU_TOKEN", "TGPU_LEASE_UNTIL", "TGPU_ERROR", "TGPU_UPDATED_AT",
    ])
    return State.PUBLISHED
