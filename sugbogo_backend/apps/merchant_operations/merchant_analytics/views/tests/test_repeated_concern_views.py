import json
from datetime import timedelta
from unittest.mock import patch

from django.test import override_settings
from django.urls import reverse
from rest_framework.test import APITestCase

from apps.reviews.models import Review
from core.tests.assertions import APIResponseAssertionsMixin

from ...models import BusinessRepeatedConcern
from ...services.tests.repeated_concern_fixtures import RepeatedConcernFixtures


class RepeatedConcernViewTests(RepeatedConcernFixtures, APIResponseAssertionsMixin, APITestCase):
    """Check access, ownership, the eight planned responses, and that reading is free."""

    FIELDS = {
        "state", "period", "updated_at", "eligible_review_count", "checked_review_count", "minimum_reviews",
        "concerns",
    }

    def setUp(self):
        super().setUp()
        self.url = reverse("merchant-analytics-premium-repeated-concerns")
        self.client.force_authenticate(user=self.merchant_a)
        clock = patch(
            "apps.merchant_operations.merchant_analytics.services.repeated_concern_report_service.timezone.now",
            return_value=self.NOW,
        )
        clock.start()
        self.addCleanup(clock.stop)
        gemini = patch(
            "apps.shared.services.gemini_structured_service.GeminiStructuredService.generate",
            side_effect=AssertionError("Opening the report must not call Gemini."),
        )
        self.gemini = gemini.start()
        self.addCleanup(gemini.stop)

    def get_state(self, expected):
        """Read the endpoint and check the shape shared by every successful state."""
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Repeated concerns retrieved successfully.")
        data = response.json()["data"]
        self.assertEqual(data["state"], expected)
        self.assertEqual(set(data), self.FIELDS)
        self.gemini.assert_not_called()
        return data

    def test_url(self):
        self.assertEqual(self.url, "/api/merchant/analytics/premium/repeated-concerns/")

    def test_ready(self):
        reviews = self.add_reviews(5)
        self.save_topics({review: ["slow_service"] if index < 3 else [] for index, review in enumerate(reviews)})
        data = self.get_state("ready")
        self.assertEqual(data["updated_at"], "2026-10-13T03:30:00Z")
        self.assertEqual(data["period"], {"start_date": "2026-09-13", "end_date": "2026-10-13"})
        concern = data["concerns"][0]
        self.assertEqual(set(concern), {"topic", "title", "review_count", "advice", "supporting_reviews"})
        self.assertEqual(concern["supporting_reviews"][0],
                         {"review_id": reviews[2].pk, "created_at": "2026-10-08T06:30:00Z"})
        self.assertNotIn("Fixture review", json.dumps(data))

    def test_preparing(self):
        self.add_reviews(5)
        self.assertIsNone(self.get_state("preparing")["updated_at"])

    def test_no_repeated_concern(self):
        self.save_topics({review: [] for review in self.add_reviews(5)})
        self.assertEqual(self.get_state("no_repeated_concern")["concerns"], [])

    def test_not_enough_reviews(self):
        self.add_reviews(4)
        self.assertEqual(self.get_state("not_enough_reviews")["eligible_review_count"], 4)

    def test_outdated(self):
        self.save_topics({review: ["price"] for review in self.add_reviews(5)})
        self.add_reviews(1)
        data = self.get_state("outdated")
        self.assertEqual((data["eligible_review_count"], data["checked_review_count"]), (6, 5))
        self.assertEqual(data["concerns"][0]["topic"], "price")

    def test_failed(self):
        self.add_reviews(5)
        BusinessRepeatedConcern.objects.create(
            BUSN_ID=self.business_a, BRCN_ATTEMPTS=3, BRCN_ATTEMPT_DATE=self.NOW.date(), BRCN_ERROR="invalid_json",
        )
        self.assertNotIn("invalid_json", json.dumps(self.get_state("failed")))

    @override_settings(REPEATED_CONCERNS_ENABLED=False)
    def test_feature_off(self):
        self.assertIsNone(self.get_state("feature_off")["eligible_review_count"])

    @override_settings(MERCHANT_PLUS_ENFORCED=True)
    def test_no_plus_access_is_refused_before_any_business_read(self):
        with patch(
            "apps.merchant_operations.business_profile.services.business_profile_service"
            ".BusinessProfileService.get_business_for_merchant",
            side_effect=AssertionError("Denied request reached the business"),
        ):
            response = self.client.get(self.url)
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["code"], "PLUS_REQUIRED")

    def test_login_and_merchant_role_are_required(self):
        self.client.force_authenticate(user=self.supporter_a)
        self.assertEqual(self.client.get(self.url).status_code, 403)
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get(self.url).status_code, 401)

    def test_merchant_sees_only_their_own_business(self):
        self.save_topics({review: ["price"] for review in self.add_reviews(5)})
        self.client.force_authenticate(user=self.merchant_b)
        with override_settings(
            REPEATED_CONCERNS_BUSINESS_IDS=frozenset({self.business_a.pk, self.business_b.pk}),
        ):
            data = self.get_state("not_enough_reviews")
        self.assertEqual((data["eligible_review_count"], data["concerns"]), (0, []))

    def test_client_cannot_choose_a_business_or_other_options(self):
        for name in ("business_id", "period", "refresh"):
            with self.subTest(name=name):
                self.assertValidationError(self.client.get(self.url, {name: "1"}), name)

    def test_other_methods_are_refused(self):
        for method in (self.client.post, self.client.put, self.client.delete):
            self.assertEqual(method(self.url).status_code, 405)

    def test_opening_twice_changes_nothing_and_starts_no_job(self):
        self.add_reviews(5)
        before = list(Review.objects.values())
        with patch("celery.app.task.Task.apply_async") as send:
            self.get_state("preparing")
            self.get_state("preparing")
        send.assert_not_called()
        self.assertFalse(BusinessRepeatedConcern.objects.exists())
        self.assertEqual(list(Review.objects.values()), before)

    def test_removed_review_hides_the_topic_on_the_next_visit(self):
        reviews = self.add_reviews(6)
        self.save_topics({review: ["safety"] if index < 3 else [] for index, review in enumerate(reviews)})
        self.assertEqual(self.get_state("ready")["concerns"][0]["topic"], "safety")
        self.change(reviews[0], REVW_CREATED_AT=self.NOW - timedelta(days=31))
        self.assertEqual(self.get_state("no_repeated_concern")["concerns"], [])
