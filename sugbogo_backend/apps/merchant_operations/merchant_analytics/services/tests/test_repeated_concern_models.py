from datetime import timedelta

from django.db import IntegrityError, transaction
from django.test import TestCase

from apps.business.models import Business
from apps.reviews.services.gemini_sentiment_contract import text_hash

from ...models import BusinessRepeatedConcern
from ..repeated_concern_eligibility import RepeatedConcernEligibilityService
from .fixtures import MerchantAnalyticsFixtures


class BusinessRepeatedConcernTests(MerchantAnalyticsFixtures, TestCase):
    """Protect one row per business and the no-copied-text rule."""

    def test_a_business_has_only_one_row(self):
        BusinessRepeatedConcern.objects.create(BUSN_ID=self.business_a)
        with self.assertRaises(IntegrityError), transaction.atomic():
            BusinessRepeatedConcern.objects.create(BUSN_ID=self.business_a)
        BusinessRepeatedConcern.objects.create(BUSN_ID=self.business_b)

    def test_row_is_deleted_with_its_business(self):
        BusinessRepeatedConcern.objects.create(BUSN_ID=self.business_b)
        Business.objects.filter(pk=self.business_b.pk).delete()
        self.assertFalse(BusinessRepeatedConcern.objects.exists())

    def test_saved_topics_apply_only_to_unchanged_reviews(self):
        kept, edited, unsorted = (self.review(self.NOW - timedelta(days=day)) for day in (3, 2, 1))
        record = BusinessRepeatedConcern(BUSN_ID=self.business_a, BRCN_SORTED_REVIEWS={
            str(kept.pk): {"hash": text_hash(kept.REVW_TEXT), "topics": ["price"]},
            str(edited.pk): {"hash": text_hash("Old text"), "topics": ["safety"]},
            "999999": {"hash": text_hash("Deleted"), "topics": ["safety"]},
        })
        reviews = RepeatedConcernEligibilityService.eligible_reviews(self.business_a.pk, reference_time=self.NOW)
        self.assertEqual(len(reviews), 3)
        self.assertEqual(record.topics_for(reviews), {kept.pk: ("price",)})
