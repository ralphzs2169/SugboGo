"""Deliver staged transit publication work through the existing Celery app."""

import logging

from celery import shared_task
from django.db import DatabaseError


logger = logging.getLogger(__name__)


@shared_task(
    name="apps.transit.tasks.process_transfer_graph_publication",
    queue="transit_graph",
    acks_late=True,
    reject_on_worker_lost=True,
    soft_time_limit=135,
    time_limit=150,
)
def process_transfer_graph_publication(job_id):
    """Handle one persisted job ID, recovering database outages through its due time or lease."""
    from apps.transit.services.transfer_graph_job_service import process

    try:
        return process(job_id)
    except DatabaseError:
        logger.warning("Transit graph database unavailable. job_id=%s", job_id)
        return "database_unavailable"


@shared_task(name="apps.transit.tasks.recover_transfer_graph_publications")
def recover_transfer_graph_publications():
    """Redispatch durable jobs which missed delivery or outlived a worker."""
    from apps.transit.services.transfer_graph_job_service import recover

    return recover()
