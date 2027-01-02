from datetime import timedelta

from django.test import TestCase

from apps.review_disputes.models import MerchantReviewDispute
from apps.reviews.models import Review
from apps.reviews.services.business_review_summary_service import BusinessReviewSummaryService

from ..repeated_concern_eligibility import RepeatedConcernEligibilityService
from .fixtures import MerchantAnalyticsFixtures


class RepeatedConcernEligibilityTests(MerchantAnalyticsFixtures, TestCase):
    """Prove every rule that lets a review count or keeps it out."""

    def add(self, days_ago=1, **values):
        review = self.review(self.NOW - timedelta(days=days_ago), status=values.pop("status", "published"),
                             business=values.pop("business", None))
        if values:
            Review.objects.filter(pk=review.pk).update(**values)
        return review

    def eligible_ids(self, business=None):
        reviews = RepeatedConcernEligibilityService.eligible_reviews(
            (business or self.business_a).pk, reference_time=self.NOW,
        )
        return [review.review_id for review in reviews]

    def dispute(self, review, status):
        return MerchantReviewDispute.objects.create(
            REVW_ID=review, BUSN_ID=review.BUSN_ID, USER_ID=self.merchant_a,
            MRDSP_REASON=MerchantReviewDispute.DisputeReason.FAKE_REVIEW, MRDSP_DESCRIPTION="Fixture dispute",
            MRDSP_ORIGINAL_REVIEW_ID=review.pk, MRDSP_ORIGINAL_BUSINESS_ID=review.BUSN_ID_id,
            MRDSP_ORIGINAL_MERCHANT_ID=self.merchant_a.pk, MRDSP_STATUS=status,
        )

    def test_returns_only_the_id_text_and_date_oldest_first(self):
        newer, older = self.add(days_ago=1), self.add(days_ago=5)
        reviews = RepeatedConcernEligibilityService.eligible_reviews(self.business_a.pk, reference_time=self.NOW)
        self.assertEqual([review.review_id for review in reviews], [older.pk, newer.pk])
        self.assertEqual(set(vars(reviews[0])), {"review_id", "text", "created_at"})
        self.assertEqual(reviews[0].text, "Fixture review")
        self.assertEqual(reviews[0].created_at, self.NOW - timedelta(days=5))

    def test_only_published_reviews_count(self):
        published = self.add()
        for status in Review.ReviewStatus.values:
            if status != Review.ReviewStatus.PUBLISHED:
                self.add(status=status)
        self.assertEqual(self.eligible_ids(), [published.pk])

    def test_thirty_day_limit(self):
        exactly_thirty_days = self.add(days_ago=30)
        too_old, future = self.add(), self.add()
        Review.objects.filter(pk=too_old.pk).update(
            REVW_CREATED_AT=self.NOW - timedelta(days=30, microseconds=1))
        Review.objects.filter(pk=future.pk).update(REVW_CREATED_AT=self.NOW + timedelta(microseconds=1))
        self.assertEqual(self.eligible_ids(), [exactly_thirty_days.pk])

    def test_device_abuse_flag_is_excluded(self):
        self.add(REVW_IS_DEVICE_ABUSE_FLAGGED=True)
        self.assertEqual(self.eligible_ids(), [])

    def test_duplicate_content_is_excluded_even_with_other_reasons(self):
        self.add(REVW_RELIABILITY_REASONS=["duplicate_content"])
        self.add(REVW_RELIABILITY_REASONS=["rapid_submission", "duplicate_content"])
        kept = self.add(REVW_RELIABILITY_REASONS=[])
        self.assertEqual(self.eligible_ids(), [kept.pk])

    def test_blank_reviews_are_excluded(self):
        for text in ("", "   ", "\n\t", "\u00a0"):
            self.add(REVW_TEXT=text)
        self.assertEqual(self.eligible_ids(), [])

    def test_only_a_pending_dispute_excludes_a_review(self):
        for status in MerchantReviewDispute.DisputeStatus.values:
            with self.subTest(status=status):
                review = self.add()
                self.dispute(review, status)
                check = self.assertNotIn if status == "pending" else self.assertIn
                check(review.pk, self.eligible_ids())

    def test_review_returns_once_when_its_dispute_is_dismissed(self):
        review = self.add()
        self.dispute(review, "withdrawn")
        dispute = self.dispute(review, "pending")
        self.assertEqual(self.eligible_ids(), [])
        MerchantReviewDispute.objects.filter(pk=dispute.pk).update(MRDSP_STATUS="dismissed")
        self.assertEqual(self.eligible_ids(), [review.pk])

    def test_reports_alone_do_not_exclude_a_review(self):
        reported = self.add(REVW_IS_REPORT_FLAGGED=True, REVW_REPORT_COUNT=9)
        self.assertEqual(self.eligible_ids(), [reported.pk])

    def test_other_businesses_are_never_included(self):
        own, other = self.add(), self.add(business=self.business_b)
        self.assertEqual(self.eligible_ids(), [own.pk])
        self.assertEqual(self.eligible_ids(self.business_b), [other.pk])

    def test_free_summary_rules_are_unchanged(self):
        flagged = self.add(REVW_IS_DEVICE_ABUSE_FLAGGED=True)
        summary_ids = BusinessReviewSummaryService.eligible_reviews(
            self.business_a.pk, reference_time=self.NOW,
        ).values_list("REVW_ID", flat=True)
        self.assertEqual(list(summary_ids), [flagged.pk])
