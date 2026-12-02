"""Process durable graph publication jobs with bounded stages and renewable ownership."""

import logging
from datetime import timedelta
from uuid import uuid4

from django.db import DatabaseError, IntegrityError, transaction
from django.db.models import Q
from django.db.models.functions import Now
from rest_framework.exceptions import ValidationError

from apps.transit.services.incremental_transfer_graph_service import (
    GraphBuildError,
    IncrementalTransferGraph,
    SupersededGraphBuild,
)
from apps.transit.services.staged_transit_network import graph_inventory, lock_transit_writes
from apps.transit.services.transfer_graph_publication_service import (
    OPEN_STATES,
    RETRYABLE,
    ChangedGraphProfile,
    LostGraphJob,
    StaleGraphJob,
    State,
    _require_enabled,
    database_clock,
    locked_pointer,
    owned_job,
    publication_enabled,
    publish,
    status,
)
from apps.transit.services.transfer_graph_storage_service import FINAL_PAIR_STATES, discovery_fingerprint
from apps.transit.transfer_graph_models import (
    TransferGraphActiveRevision,
    TransferGraphBuild,
    TransferGraphPublication,
    TransferGraphRevision,
)


logger = logging.getLogger(__name__)
LEASE_SECONDS = 180
PAIRS_PER_STAGE = 4
MAX_ATTEMPTS = 3
RECOVERY_LIMIT = 20


def dispatch(job_id):
    """Send the durable job ID once and leave dispatch failures for Beat recovery."""
    from apps.transit.tasks import process_transfer_graph_publication

    try:
        process_transfer_graph_publication.apply_async(args=[job_id], retry=False)
    except Exception as error:
        logger.warning("Transit graph dispatch failed. job_id=%s error=%s", job_id, type(error).__name__)
        return False
    return True


def recover():
    """Redispatch due pending, ready and expired jobs in a bounded scan."""
    if not publication_enabled():
        return 0
    due = TransferGraphPublication.objects.filter(TGPU_STATE__in=OPEN_STATES).filter(
        Q(TGPU_TOKEN__isnull=True, TGPU_DUE_AT__lte=Now())
        | Q(TGPU_LEASE_UNTIL__lte=Now()),
    ).order_by("TGPU_DUE_AT", "TGPU_ID").values_list("pk", flat=True)[:RECOVERY_LIMIT]
    return sum(dispatch(job_id) for job_id in list(due))


def _save_job(job):
    """Persist only the mutable lifecycle and progress columns."""
    job.save(update_fields=[
        "TGPU_STATE",
        "TGPU_TARGET",
        "TGPU_TOKEN",
        "TGPU_LEASE_UNTIL",
        "TGPU_DUE_AT",
        "TGPU_ATTEMPTS",
        "TGPU_PAIR_TOTAL",
        "TGPU_PAIR_DONE",
        "TGPU_PAIR_REUSED",
        "TGPU_PAIR_CALCULATED",
        "TGPU_ERROR",
        "TGPU_UPDATED_AT",
    ])


def _release(job):
    """Clear owned state without affecting the staged inputs or committed pair checkpoints."""
    job.TGPU_TOKEN = None
    job.TGPU_LEASE_UNTIL = None


@transaction.atomic
def claim(job_id):
    """Claim a due or expired job once, using the database rather than broker delivery state."""
    job = TransferGraphPublication.objects.select_for_update().filter(pk=job_id).first()
    if job is None or job.TGPU_STATE not in OPEN_STATES:
        return None
    now = database_clock()
    if job.TGPU_TOKEN is None:
        if job.TGPU_DUE_AT > now:
            return None
    elif job.TGPU_LEASE_UNTIL > now:
        return None
    if not TransferGraphActiveRevision.objects.filter(pk=1, TGRV_ID_id=job.TGPU_BASE_id).exists():
        job.TGPU_STATE = State.SUPERSEDED
        job.TGPU_ERROR = "stale_base"
        _release(job)
        _save_job(job)
        return None
    if job.TGPU_ATTEMPTS >= MAX_ATTEMPTS:
        job.TGPU_STATE = State.FAILED
        if job.TGPU_TOKEN is not None:
            job.TGPU_ERROR = "lease_expired"
        _release(job)
        _save_job(job)
        return None
    if job.TGPU_STATE != State.READY:
        job.TGPU_STATE = State.PROCESSING
    job.TGPU_TOKEN = uuid4()
    job.TGPU_LEASE_UNTIL = now + timedelta(seconds=LEASE_SECONDS)
    job.TGPU_ATTEMPTS += 1
    _save_job(job)
    return job


@transaction.atomic
def renew(job_id, token):
    """Renew only the current live owner and recheck that its source is still active."""
    job = owned_job(job_id, token)
    if not TransferGraphActiveRevision.objects.filter(pk=1, TGRV_ID_id=job.TGPU_BASE_id).exists():
        raise StaleGraphJob()
    job.TGPU_LEASE_UNTIL = database_clock() + timedelta(seconds=LEASE_SECONDS)
    job.save(update_fields=["TGPU_LEASE_UNTIL", "TGPU_UPDATED_AT"])


@transaction.atomic
def _record_stage(job_id, token, report):
    """Save committed progress and either schedule another stage or retain ownership to publish."""
    job = owned_job(job_id, token)
    completed = report["eligible_pairs"] - report["pending"]
    operations = report["completed_operations"]
    reused = operations.get("reuse", 0)
    calculated = operations.get("generate", 0) + operations.get("recalculate", 0)
    if (
        job.TGPU_PAIR_REUSED is not None
        and job.TGPU_PAIR_CALCULATED is not None
        and report["resumed_pairs"] == job.TGPU_PAIR_DONE
        and completed == job.TGPU_PAIR_DONE + reused + calculated
    ):
        job.TGPU_PAIR_REUSED += reused
        job.TGPU_PAIR_CALCULATED += calculated
    else:
        job.TGPU_PAIR_REUSED = None
        job.TGPU_PAIR_CALCULATED = None
    job.TGPU_TARGET_id = report["revision_id"]
    job.TGPU_PAIR_TOTAL = report["eligible_pairs"]
    job.TGPU_PAIR_DONE = completed
    job.TGPU_DUE_AT = database_clock()
    job.TGPU_ERROR = ""
    if report["status"] == "sealed":
        job.TGPU_STATE = State.READY
        job.TGPU_ATTEMPTS = 1
        job.TGPU_LEASE_UNTIL = job.TGPU_DUE_AT + timedelta(seconds=LEASE_SECONDS)
    else:
        job.TGPU_STATE = State.PENDING
        job.TGPU_ATTEMPTS = 0
        _release(job)
        transaction.on_commit(lambda: dispatch(job.pk), robust=True)
    _save_job(job)
    return job.TGPU_STATE


def _refresh_progress(job, generator):
    """Record already committed memberships even when the active calculation fails."""
    if generator is None or generator.fingerprint != job.TGPU_PROFILE:
        return
    build = TransferGraphBuild.objects.filter(TGBL_KEY=generator.key).select_related("TGBL_TARGET").first()
    job.TGPU_PAIR_TOTAL = len(generator.expected_pairs)
    if build is not None:
        job.TGPU_TARGET_id = build.TGBL_TARGET_id
        completed = build.TGBL_TARGET.pair_memberships.filter(
            TGPR_ID__TGPR_STATE__in=FINAL_PAIR_STATES,
        ).count()
        if completed != job.TGPU_PAIR_DONE:
            job.TGPU_PAIR_REUSED = None
            job.TGPU_PAIR_CALCULATED = None
        job.TGPU_PAIR_DONE = completed


@transaction.atomic
def _failure(job_id, token, code, generator):
    """Fence stale workers and persist bounded retry demand or a sanitized terminal failure."""
    job = owned_job(job_id, token)
    _refresh_progress(job, generator)
    job.TGPU_ERROR = code
    _release(job)
    if code == "stale_base":
        job.TGPU_STATE = State.SUPERSEDED
    elif code not in RETRYABLE or job.TGPU_ATTEMPTS >= MAX_ATTEMPTS:
        job.TGPU_STATE = State.FAILED
    else:
        if job.TGPU_STATE != State.READY:
            job.TGPU_STATE = State.PENDING
        job.TGPU_DUE_AT = database_clock() + timedelta(seconds=30 * job.TGPU_ATTEMPTS)
    _save_job(job)
    return job.TGPU_STATE


def process(job_id):
    """Resume one bounded stage, then publish a fully sealed revision under the same owner."""
    if not publication_enabled():
        return "disabled"
    job = claim(job_id)
    if job is None:
        return "unclaimed"
    token = job.TGPU_TOKEN
    generator = None
    try:
        if job.TGPU_STATE != State.READY:
            generator = IncrementalTransferGraph(
                base_revision_id=job.TGPU_BASE_id,
                target=graph_inventory(job.TGPU_NETWORK),
                planning_epoch=job.TGPU_BUILD_EPOCH,
            )
            if generator.fingerprint != job.TGPU_PROFILE:
                raise ChangedGraphProfile()
            report = generator.build(
                maximum_pairs=PAIRS_PER_STAGE,
                check_owner=lambda: renew(job_id, token),
            )
            if _record_stage(job_id, token, report) == State.PENDING:
                return State.PENDING
        return publish(job_id, token)
    except LostGraphJob:
        return "lost_ownership"
    except (StaleGraphJob, SupersededGraphBuild):
        code = "stale_base"
    except ChangedGraphProfile:
        code = "profile_changed"
    except GraphBuildError:
        code = "pair_failed"
    except (IntegrityError, ValidationError):
        code = "invalid_target"
    except DatabaseError:
        code = "database_unavailable"
    except Exception as error:
        logger.warning("Transit graph worker failed. job_id=%s error=%s", job_id, type(error).__name__)
        code = "worker_failed"
    try:
        return _failure(job_id, token, code, generator)
    except LostGraphJob:
        return "lost_ownership"


@transaction.atomic
def retry(job_id):
    """Resubmit eligible failed work while its request is still the latest against the active base."""
    _require_enabled()
    lock_transit_writes()
    pointer = locked_pointer()
    job = TransferGraphPublication.objects.select_for_update().filter(pk=job_id).first()
    if job is None or job.TGPU_STATE != State.FAILED or job.TGPU_ERROR not in RETRYABLE:
        raise ValidationError("This transit graph job is not eligible for retry.")
    if (
        pointer.TGRV_ID_id != job.TGPU_BASE_id
        or TransferGraphPublication.objects.filter(TGPU_BASE_id=job.TGPU_BASE_id, pk__gt=job.pk).exists()
        or job.TGPU_PROFILE != discovery_fingerprint(logical_byte_budget=True)
    ):
        raise StaleGraphJob("The published inputs or a later request superseded this job.")
    if TransferGraphPublication.objects.filter(TGPU_STATE__in=OPEN_STATES).exists():
        raise ValidationError("A staged transit batch is already outstanding.")
    job.TGPU_STATE = State.PENDING
    if job.TGPU_TARGET_id and job.TGPU_TARGET.TGRV_STATE == TransferGraphRevision.State.SEALED:
        job.TGPU_STATE = State.READY
    job.TGPU_ATTEMPTS = 0
    job.TGPU_ERROR = ""
    job.TGPU_DUE_AT = database_clock()
    _save_job(job)
    transaction.on_commit(lambda: dispatch(job.pk), robust=True)
    return status(job.pk)
