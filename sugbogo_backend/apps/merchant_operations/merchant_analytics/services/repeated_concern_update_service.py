"""Sort new or edited reviews with Gemini, within a daily limit, and save the result."""

import logging
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID, uuid4

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.business.models import Business
from apps.reviews.services.business_review_summary_service import BusinessReviewSummaryService
from apps.reviews.services.gemini_sentiment_contract import text_hash
from apps.shared.analytics.date_ranges import MANILA
from apps.shared.services.gemini_structured_service import (
    GeminiStructuredService,
    PermanentGenerationError,
    TransientGenerationError,
)

from .. import entitlements
from ..models import BusinessRepeatedConcern
from ..repeated_concern_models import MAX_DAILY_TRIES
from .repeated_concern_contract import (
    ANSWER_SCHEMA,
    INSTRUCTION,
    MAX_OUTPUT_TOKENS,
    InvalidConcernAnswer,
    build_evidence,
    contract_version,
    parse_answer,
)
from .repeated_concern_eligibility import (
    MIN_ELIGIBLE_REVIEWS,
    EligibleReview,
    RepeatedConcernEligibilityService,
)

logger = logging.getLogger(__name__)

# Longer than the largest allowed Gemini timeout (300 seconds).
LEASE_TIME = timedelta(minutes=10)
# Waiting time after the first and second failed try.
RETRY_DELAYS = (timedelta(minutes=5), timedelta(minutes=30))


@dataclass(frozen=True)
class _Claim:
    """Hold one worker's try while Gemini is called without a database lock."""

    token: UUID
    started_at: datetime
    model: str
    eligible_count: int
    selected: list[EligibleReview]
    kept_topics: dict
    to_sort: list[EligibleReview]


class RepeatedConcernUpdateService:
    """Allow one success per business per Philippine day and at most three tries."""

    @classmethod
    def due_business_ids(cls):
        """List selected businesses not already finished, waiting, or locked."""
        if not settings.REPEATED_CONCERNS_ENABLED:
            return []
        now = timezone.now()
        records = BusinessRepeatedConcern.objects.filter(BUSN_ID_id__in=settings.REPEATED_CONCERNS_BUSINESS_IDS)
        blocked = {record.BUSN_ID_id for record in records if cls._blocked_reason(record, now)}
        return sorted(settings.REPEATED_CONCERNS_BUSINESS_IDS - blocked)

    @classmethod
    def update(cls, business_id):
        """Run at most one try and return a short outcome code."""
        if not RepeatedConcernEligibilityService.feature_enabled(business_id):
            return "feature_off"
        business = Business.objects.select_related("USER_ID").filter(pk=business_id).first()
        if business is None:
            return "missing"
        if not entitlements.merchant_has_plus_access(business.USER_ID):
            return "no_plus_access"

        claim = cls._claim(business)
        if isinstance(claim, str):
            return claim
        try:
            evidence, review_ids = build_evidence(claim.to_sort)
            answer, _ = GeminiStructuredService.generate(
                model=claim.model,
                instruction=INSTRUCTION,
                evidence=evidence,
                schema=ANSWER_SCHEMA,
                max_output_tokens=MAX_OUTPUT_TOKENS,
            )
            new_topics = parse_answer(answer, review_ids)
        except (TransientGenerationError, InvalidConcernAnswer) as error:
            return cls._save_failure(business_id, claim, str(error))
        except PermanentGenerationError as error:
            return cls._save_failure(business_id, claim, str(error), stop_today=True)
        except Exception as error:
            # Log only the type: the message could contain review text.
            logger.error("Repeated concerns update failed: business=%s type=%s", business_id, type(error).__name__)
            return cls._save_failure(business_id, claim, "unexpected_error")
        return cls._save_success(business_id, claim, new_topics)

    @staticmethod
    def _blocked_reason(record, now):
        """Apply the daily success limit, lock, try limit, and waiting time."""
        succeeded_at = record.BRCN_SUCCEEDED_AT
        if succeeded_at and succeeded_at.astimezone(MANILA).date() == now.astimezone(MANILA).date():
            return "already_updated_today"
        if record.is_locked(now):
            return "locked"
        if record.tries_used_up(now):
            return "tries_used_up"
        if record.BRCN_RETRY_AT and record.BRCN_RETRY_AT > now:
            return "waiting_to_retry"
        return None

    @classmethod
    def _claim(cls, business):
        """Take the lock and count one try, or return why no try is needed."""
        now = timezone.now()
        model = settings.GEMINI_KEYWORD_MODEL
        reviews = RepeatedConcernEligibilityService.eligible_reviews(business.pk, reference_time=now)
        if len(reviews) < MIN_ELIGIBLE_REVIEWS:
            return "not_enough_reviews"
        selected = RepeatedConcernEligibilityService.select_reviews(reviews)

        with transaction.atomic():
            BusinessRepeatedConcern.objects.get_or_create(BUSN_ID=business)
            record = BusinessRepeatedConcern.objects.select_for_update().get(BUSN_ID=business)
            blocked = cls._blocked_reason(record, now)
            if blocked:
                return blocked
            kept_topics = (
                record.topics_for(selected) if record.BRCN_CONTRACT_VERSION == contract_version(model) else {}
            )
            to_sort = [review for review in selected if review.review_id not in kept_topics]
            if not to_sort:
                return "no_changes"

            claim = _Claim(
                token=uuid4(), started_at=now, model=model, eligible_count=len(reviews),
                selected=selected, kept_topics=kept_topics, to_sort=to_sort,
            )
            record.BRCN_ATTEMPTS = record.tries_today(now) + 1
            record.BRCN_ATTEMPT_DATE = now.astimezone(MANILA).date()
            record.BRCN_RETRY_AT = None
            record.BRCN_ERROR = ""
            record.BRCN_LEASE_TOKEN = claim.token
            record.BRCN_LEASE_UNTIL = now + LEASE_TIME
            record.save()
        return claim

    @staticmethod
    def _locked_record(business_id, claim):
        """Return the row only while this worker still owns it."""
        return (
            BusinessRepeatedConcern.objects.select_for_update()
            .filter(BUSN_ID_id=business_id, BRCN_LEASE_TOKEN=claim.token)
            .first()
        )

    @classmethod
    @transaction.atomic
    def _save_success(cls, business_id, claim, new_topics):
        """Replace the saved sorting in one step."""
        record = cls._locked_record(business_id, claim)
        if record is None:
            return "replaced_by_another_worker"
        topics = {**claim.kept_topics, **new_topics}
        record.BRCN_SORTED_REVIEWS = {
            str(review.review_id): {"hash": text_hash(review.text), "topics": list(topics[review.review_id])}
            for review in claim.selected
        }
        record.BRCN_CONTRACT_VERSION = contract_version(claim.model)
        record.BRCN_ELIGIBLE_COUNT = claim.eligible_count
        record.BRCN_CHECKED_COUNT = len(claim.selected)
        record.BRCN_COVERAGE_START = claim.started_at - timedelta(days=BusinessReviewSummaryService.WINDOW_DAYS)
        record.BRCN_COVERAGE_END = claim.started_at
        record.BRCN_SUCCEEDED_AT = timezone.now()
        record.BRCN_LEASE_TOKEN = None
        record.BRCN_LEASE_UNTIL = None
        record.save()
        return "updated"

    @classmethod
    @transaction.atomic
    def _save_failure(cls, business_id, claim, error_code, stop_today=False):
        """Keep the old result, record a safe code, and plan the next try if any is left."""
        record = cls._locked_record(business_id, claim)
        if record is None:
            return "replaced_by_another_worker"
        if stop_today:
            # A setup problem cannot fix itself, so use up today's remaining tries.
            record.BRCN_ATTEMPTS = MAX_DAILY_TRIES
        if record.BRCN_ATTEMPTS < MAX_DAILY_TRIES:
            record.BRCN_RETRY_AT = timezone.now() + RETRY_DELAYS[record.BRCN_ATTEMPTS - 1]
        record.BRCN_ERROR = error_code
        record.BRCN_LEASE_TOKEN = None
        record.BRCN_LEASE_UNTIL = None
        record.save()
        return "failed"
