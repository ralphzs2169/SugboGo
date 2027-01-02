from datetime import timedelta

from django.conf import settings
from django.test import override_settings

from apps.reviews.models import Review
from apps.reviews.services.gemini_sentiment_contract import text_hash

from ...models import BusinessRepeatedConcern
from ..repeated_concern_contract import contract_version
from .fixtures import MerchantAnalyticsFixtures


class RepeatedConcernFixtures(MerchantAnalyticsFixtures):
    """Turn the feature on for business A and save fake sorting results."""

    def setUp(self):
        super().setUp()
        enabled = override_settings(
            REPEATED_CONCERNS_ENABLED=True,
            REPEATED_CONCERNS_BUSINESS_IDS=frozenset({self.business_a.pk}),
            MERCHANT_PLUS_ENFORCED=False,
        )
        enabled.enable()
        self.addCleanup(enabled.disable)

    def add_reviews(self, count, business=None):
        """Create eligible reviews one hour apart, oldest first."""
        return [
            self.review(self.NOW - timedelta(days=5) + timedelta(hours=index), business=business)
            for index in range(count)
        ]

    def save_topics(self, topics_by_review, **values):
        """Save a successful result for {review: [topic codes]}."""
        defaults = {
            "BRCN_SORTED_REVIEWS": {
                str(review.pk): {"hash": text_hash(review.REVW_TEXT), "topics": topics}
                for review, topics in topics_by_review.items()
            },
            "BRCN_CONTRACT_VERSION": contract_version(settings.GEMINI_KEYWORD_MODEL),
            "BRCN_SUCCEEDED_AT": self.NOW - timedelta(hours=1),
            **values,
        }
        return BusinessRepeatedConcern.objects.update_or_create(BUSN_ID=self.business_a, defaults=defaults)[0]

    def change(self, review, **values):
        """Change a saved review without triggering unrelated review work."""
        Review.objects.filter(pk=review.pk).update(**values)
