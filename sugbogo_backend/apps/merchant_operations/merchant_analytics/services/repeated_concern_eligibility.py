"""Choose which reviews may count toward Repeated concerns."""

from dataclasses import dataclass
from datetime import datetime

from django.conf import settings

from apps.review_disputes.models import MerchantReviewDispute
from apps.reviews.models import Review
from apps.reviews.services.business_review_summary_service import BusinessReviewSummaryService
from apps.reviews.services.review_keyword_service import ReviewKeywordService

MIN_ELIGIBLE_REVIEWS = 5


@dataclass(frozen=True)
class EligibleReview:
    """Hold only what this feature needs; no author or account details."""

    review_id: int
    text: str
    created_at: datetime


class RepeatedConcernEligibilityService:
    """Apply stricter rules than the free summary without changing the summary."""

    @staticmethod
    def feature_enabled(business_id):
        """Require both the on/off setting and a place on the business list."""
        return settings.REPEATED_CONCERNS_ENABLED and business_id in settings.REPEATED_CONCERNS_BUSINESS_IDS

    @staticmethod
    def select_reviews(reviews):
        """Use the free summary's sampling: at most 100 reviews, evenly spread over time."""
        return ReviewKeywordService._select_reviews(reviews)

    @staticmethod
    def eligible_reviews(business_id, reference_time=None):
        """Return eligible reviews of one business, oldest first.

        A review that people only reported stays eligible, so a group cannot hide
        real criticism by reporting it.
        """
        rows = (
            # Published and created in the last 30 days.
            BusinessReviewSummaryService.eligible_reviews(
                business_id, reference_time=reference_time,
            )
            .filter(REVW_IS_DEVICE_ABUSE_FLAGGED=False)
            .exclude(REVW_RELIABILITY_REASONS__contains=[Review.ReliabilityReason.DUPLICATE_CONTENT.value])
            .exclude(merchant_disputes__MRDSP_STATUS=MerchantReviewDispute.DisputeStatus.PENDING)
            .order_by("REVW_CREATED_AT", "REVW_ID")
            .values_list("REVW_ID", "REVW_TEXT", "REVW_CREATED_AT")
        )
        return [
            EligibleReview(review_id=review_id, text=text, created_at=created_at)
            for review_id, text, created_at in rows
            if text.strip()
        ]
