"""Recount saved topics for the merchant. Reading never calls Gemini."""

from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from apps.reviews.services.business_review_summary_service import BusinessReviewSummaryService
from apps.shared.analytics.date_ranges import MANILA

from ..models import BusinessRepeatedConcern
from ..repeated_concern_topics import REPEATED_CONCERN_TOPICS
from .repeated_concern_contract import contract_version
from .repeated_concern_eligibility import MIN_ELIGIBLE_REVIEWS, RepeatedConcernEligibilityService

MIN_REVIEWS_PER_TOPIC = 3
MAX_TOPICS = 3
ALWAYS_FIRST_TOPIC = "safety"


class RepeatedConcernReportService:
    """Build the report from saved topics and the reviews that are eligible right now."""

    @classmethod
    def get_report(cls, business_id, now=None):
        """Return one state with counts, dates, topics, advice, and supporting reviews."""
        now = now or timezone.now()
        report = {
            "state": "feature_off",
            "period": {
                "start_date": cls._manila_date(now - timedelta(days=BusinessReviewSummaryService.WINDOW_DAYS)),
                "end_date": cls._manila_date(now),
            },
            "updated_at": None,
            "eligible_review_count": None,
            "checked_review_count": None,
            "minimum_reviews": MIN_ELIGIBLE_REVIEWS,
            "concerns": [],
        }
        if not RepeatedConcernEligibilityService.feature_enabled(business_id):
            return report

        reviews = RepeatedConcernEligibilityService.eligible_reviews(business_id, reference_time=now)
        record = BusinessRepeatedConcern.objects.filter(BUSN_ID_id=business_id).first()
        topics_by_review = record.topics_for(reviews) if record else {}
        report.update(
            updated_at=record.BRCN_SUCCEEDED_AT if record else None,
            eligible_review_count=len(reviews),
            checked_review_count=len(topics_by_review),
        )
        if len(reviews) < MIN_ELIGIBLE_REVIEWS:
            report["state"] = "not_enough_reviews"
            return report
        if record is None or record.BRCN_SUCCEEDED_AT is None:
            report["state"] = "failed" if record and record.tries_used_up(now) else "preparing"
            return report

        report["concerns"] = cls._concerns(reviews, topics_by_review)
        if cls._needs_update(record, reviews, topics_by_review):
            report["state"] = "outdated"
        else:
            report["state"] = "ready" if report["concerns"] else "no_repeated_concern"
        return report

    @staticmethod
    def _manila_date(moment):
        return moment.astimezone(MANILA).date()

    @staticmethod
    def _needs_update(record, reviews, topics_by_review):
        """Detect new or edited reviews, or instructions that changed since the last update."""
        return (
            record.BRCN_CONTRACT_VERSION != contract_version(settings.GEMINI_KEYWORD_MODEL)
            or any(
                review.review_id not in topics_by_review
                for review in RepeatedConcernEligibilityService.select_reviews(reviews)
            )
        )

    @staticmethod
    def _concerns(reviews, topics_by_review):
        """Keep topics with enough different reviews: Safety first, then highest count."""
        concerns = []
        for topic in REPEATED_CONCERN_TOPICS:
            supporting = [
                review for review in reversed(reviews)
                if topic.code in topics_by_review.get(review.review_id, ())
            ]
            if len(supporting) >= MIN_REVIEWS_PER_TOPIC:
                concerns.append({
                    "topic": topic.code,
                    "title": topic.title,
                    "review_count": len(supporting),
                    "advice": topic.advice,
                    "supporting_reviews": [
                        {"review_id": review.review_id, "created_at": review.created_at} for review in supporting
                    ],
                })
        # Python keeps equal items in place, so the topic list order decides ties.
        concerns.sort(key=lambda concern: (concern["topic"] != ALWAYS_FIRST_TOPIC, -concern["review_count"]))
        return concerns[:MAX_TOPICS]
