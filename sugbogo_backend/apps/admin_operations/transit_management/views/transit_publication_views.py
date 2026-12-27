"""Expose authorized publication status, staged mutation results and retry."""

from functools import wraps

from django.db import transaction
from rest_framework import status
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.views import APIView

from apps.admin_operations.transit_management.serializers.transit_publication_serializers import (
    TransitPublicationStatusSerializer,
)
from apps.admin_operations.transit_management.services.transit_publication_service import (
    AdminTransitRequest,
    TransitBaseChanged,
    TransitPublicationOutstanding,
)
from apps.admin_operations.transit_management.views import ADMIN_PERMISSIONS
from apps.transit.services import transfer_graph_job_service as jobs
from apps.transit.services import transfer_graph_publication_service as publications
from apps.transit.transfer_graph_models import TransferGraphActiveRevision, TransferGraphPublication
from core.responses import success_response


class TransitRetryConflict(APIException):
    """Refuse a retry that cannot legitimately own the current network."""

    status_code = 409
    default_code = "transit_retry_conflict"
    default_detail = "This transit publication is no longer eligible for retry."


def publication_response(
    job,
    *,
    duplicate=False,
):
    """Return acceptance for an outstanding job or the stored terminal result."""
    if job["state"] in publications.OPEN_STATES:
        http_status = status.HTTP_202_ACCEPTED
        message = "Transit publication accepted."
    else:
        http_status = status.HTTP_200_OK
        message = "Transit publication status retrieved."
    return success_response(
        data={"job": TransitPublicationStatusSerializer(job).data, "duplicate": duplicate},
        message=message,
        status_code=http_status,
    )


def admin_transit_mutation(method):
    """Keep synchronous contracts by default and replay staged requests before CRUD validation."""
    @wraps(method)
    def wrapped(
        view,
        request,
        *args,
        **kwargs,
    ):
        """Execute the authorized handler with its publication context when enabled."""
        if not publications.publication_enabled():
            return method(view, request, *args, **kwargs)
        publication = AdminTransitRequest.from_request(request)
        try:
            with transaction.atomic():
                previous = publication.lock_and_find()
                if previous is not None:
                    return publication_response(previous, duplicate=True)
                job = method(view, request, *args, publication=publication, **kwargs)
                return publication_response(job)
        except publications.StaleGraphJob as error:
            raise TransitBaseChanged() from error
        except publications.OutstandingGraphJob as error:
            raise TransitPublicationOutstanding() from error

    return wrapped


class TransitPublicationView(APIView):
    """Report publication mode, active revision and the current outstanding job."""

    permission_classes = ADMIN_PERMISSIONS

    def get(
        self,
        request,
    ):
        """Supply a base revision for editor submissions."""
        enabled = publications.publication_enabled()
        revision_id = None
        outstanding_id = None
        if enabled:
            revision_id = TransferGraphActiveRevision.objects.filter(pk=1).values_list(
                "TGRV_ID_id",
                flat=True,
            ).first()
            outstanding_id = TransferGraphPublication.objects.filter(
                TGPU_STATE__in=publications.OPEN_STATES,
            ).values_list("pk", flat=True).first()
        return success_response(
            data={
                "enabled": enabled,
                "active_revision_id": revision_id,
                "outstanding_job_id": outstanding_id,
            },
            message="Transit publication configuration retrieved.",
        )


class TransitPublicationJobView(APIView):
    """Read the sanitized record for an accepted publication job."""

    permission_classes = ADMIN_PERMISSIONS

    def get(
        self,
        request,
        job_id,
    ):
        """Return current durable progress or the terminal outcome."""
        return success_response(
            data=TransitPublicationStatusSerializer(publications.status(job_id)).data,
            message="Transit publication status retrieved.",
        )


class TransitPublicationRetryView(APIView):
    """Retry a failed job through the existing durable ownership and base checks."""

    permission_classes = ADMIN_PERMISSIONS

    def post(
        self,
        request,
        job_id,
    ):
        """Return acceptance when the failed job becomes runnable."""
        publications.status(job_id)
        try:
            job = jobs.retry(job_id)
        except ValidationError as error:
            raise TransitRetryConflict() from error
        return publication_response(job)
