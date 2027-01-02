"""Background work for Repeated concerns. Both tasks do nothing while it is off."""

from celery import shared_task
from django.conf import settings

from .services.repeated_concern_update_service import RepeatedConcernUpdateService


@shared_task(name="apps.merchant_operations.merchant_analytics.tasks.update_repeated_concerns")
def update_repeated_concerns(business_id):
    """Update one business; the service applies every limit again."""
    return RepeatedConcernUpdateService.update(business_id)


@shared_task(name="apps.merchant_operations.merchant_analytics.tasks.schedule_repeated_concerns")
def schedule_repeated_concerns():
    """Send one job per due business. Unstarted jobs expire before the next check."""
    business_ids = RepeatedConcernUpdateService.due_business_ids()
    for business_id in business_ids:
        update_repeated_concerns.apply_async((business_id,), expires=settings.REPEATED_CONCERNS_CHECK_SECONDS)
    return len(business_ids)
