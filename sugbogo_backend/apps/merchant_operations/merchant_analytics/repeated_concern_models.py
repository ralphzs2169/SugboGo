"""Save how Gemini sorted each review, without copying any review text."""

from django.db import models

from apps.business.models import Business
from apps.reviews.services.gemini_sentiment_contract import text_hash
from apps.shared.analytics.date_ranges import MANILA

MAX_DAILY_TRIES = 3


class BusinessRepeatedConcern(models.Model):
    """Keep one business's saved sorting plus its daily limit, retries, and lock."""

    BRCN_ID = models.BigAutoField(primary_key=True)
    BUSN_ID = models.OneToOneField(
        Business,
        on_delete=models.CASCADE,
        db_column="BUSN_ID",
        related_name="repeated_concern",
    )

    # {"<review ID>": {"hash": "<text fingerprint>", "topics": ["<topic code>"]}}
    BRCN_SORTED_REVIEWS = models.JSONField(default=dict, blank=True)
    BRCN_CONTRACT_VERSION = models.CharField(max_length=64, blank=True, default="")

    # Facts about the last successful update.
    BRCN_ELIGIBLE_COUNT = models.PositiveIntegerField(default=0)
    BRCN_CHECKED_COUNT = models.PositiveIntegerField(default=0)
    BRCN_COVERAGE_START = models.DateTimeField(null=True, blank=True)
    BRCN_COVERAGE_END = models.DateTimeField(null=True, blank=True)
    BRCN_SUCCEEDED_AT = models.DateTimeField(null=True, blank=True)

    # Tries belong to one Philippine calendar day.
    BRCN_ATTEMPTS = models.PositiveSmallIntegerField(default=0)
    BRCN_ATTEMPT_DATE = models.DateField(null=True, blank=True)
    BRCN_RETRY_AT = models.DateTimeField(null=True, blank=True)
    BRCN_ERROR = models.CharField(max_length=64, blank=True, default="")

    # Only the worker holding the current token may save a result.
    BRCN_LEASE_TOKEN = models.UUIDField(null=True, blank=True)
    BRCN_LEASE_UNTIL = models.DateTimeField(null=True, blank=True)

    BRCN_CREATED_AT = models.DateTimeField(auto_now_add=True)
    BRCN_UPDATED_AT = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "BUSINESS_REPEATED_CONCERN"
        indexes = [
            models.Index(fields=["BRCN_RETRY_AT"], name="repeated_concern_retry_idx"),
        ]

    def topics_for(self, reviews):
        """Return {review ID: topic codes} for reviews whose text has not changed."""
        result = {}
        for review in reviews:
            saved = self.BRCN_SORTED_REVIEWS.get(str(review.review_id))
            if saved is not None and saved["hash"] == text_hash(review.text):
                result[review.review_id] = tuple(saved["topics"])
        return result

    def tries_today(self, now):
        """Count tries made on the current Philippine day."""
        return self.BRCN_ATTEMPTS if self.BRCN_ATTEMPT_DATE == now.astimezone(MANILA).date() else 0

    def is_locked(self, now):
        """Tell whether a worker is still updating this business."""
        return self.BRCN_LEASE_UNTIL is not None and self.BRCN_LEASE_UNTIL > now

    def tries_used_up(self, now):
        """Tell whether today's last try has ended without success."""
        return self.tries_today(now) >= MAX_DAILY_TRIES and not self.is_locked(now)
