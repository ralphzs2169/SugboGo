from datetime import timedelta

from django.test import TestCase, override_settings

from apps.review_disputes.models import MerchantReviewDispute
from apps.reviews.models import Review

from ...models import BusinessRepeatedConcern
from ...repeated_concern_topics import REPEATED_CONCERN_TOPICS
from ..repeated_concern_report_service import RepeatedConcernReportService
from .repeated_concern_fixtures import RepeatedConcernFixtures


class RepeatedConcernReportTests(RepeatedConcernFixtures, TestCase):
    """Prove counting, ranking, instant removal, and every state."""

    def report(self, now=None):
        return RepeatedConcernReportService.get_report(self.business_a.pk, now=now or self.NOW)

    def save_counts(self, **counts):
        """Give each topic its count, using the same pool of reviews."""
        reviews = self.add_reviews(max(5, *counts.values()))
        self.save_topics({
            review: [topic for topic, count in counts.items() if index < count]
            for index, review in enumerate(reviews)
        })
        return reviews

    def shown(self):
        return [(concern["topic"], concern["review_count"]) for concern in self.report()["concerns"]]

    def test_ready_report_has_counts_dates_advice_and_newest_supporting_reviews(self):
        reviews = self.save_counts(slow_service=3)
        self.assertEqual(self.report(), {
            "state": "ready",
            "period": {
                "start_date": (self.NOW - timedelta(days=30)).date(),
                "end_date": self.NOW.date(),
            },
            "updated_at": self.NOW - timedelta(hours=1),
            "eligible_review_count": 5,
            "checked_review_count": 5,
            "minimum_reviews": 5,
            "concerns": [{
                "topic": "slow_service",
                "title": "Slow service",
                "review_count": 3,
                "advice": "Check your busiest hours and consider adding help.",
                "supporting_reviews": [
                    {"review_id": review.pk, "created_at": review.REVW_CREATED_AT}
                    for review in (reviews[2], reviews[1], reviews[0])
                ],
            }],
        })

    def test_a_topic_needs_three_different_reviews(self):
        self.save_counts(price=2, cleanliness=3)
        self.assertEqual(self.shown(), [("cleanliness", 3)])

    def test_highest_counts_first_and_at_most_three(self):
        self.save_counts(slow_service=3, price=5, cleanliness=4, hard_to_find=6)
        self.assertEqual(self.shown(), [("hard_to_find", 6), ("price", 5), ("cleanliness", 4)])

    def test_ties_use_the_fixed_topic_order(self):
        self.save_counts(space_and_facilities=3, booking_problems=3, price=3, slow_service=3)
        self.assertEqual(self.shown(), [("slow_service", 3), ("price", 3), ("booking_problems", 3)])

    def test_safety_is_first_even_with_the_lowest_count(self):
        self.save_counts(slow_service=6, price=5, cleanliness=4, safety=3)
        self.assertEqual(self.shown(), [("safety", 3), ("slow_service", 6), ("price", 5)])

    def test_safety_below_three_reviews_is_not_shown(self):
        self.save_counts(slow_service=6, safety=2)
        self.assertEqual(self.shown(), [("slow_service", 6)])

    def test_internal_answers_are_never_shown(self):
        self.save_counts(other=5)
        self.assertEqual(self.report()["state"], "no_repeated_concern")
        self.save_topics({review: ["no_problem"] for review in Review.objects.all()})
        self.assertEqual(self.report()["concerns"], [])

    def test_every_topic_can_be_shown_with_its_advice(self):
        reviews = self.add_reviews(5)
        for topic in REPEATED_CONCERN_TOPICS:
            with self.subTest(topic=topic.code):
                self.save_topics({review: [topic.code] for review in reviews})
                concern = self.report()["concerns"][0]
                self.assertEqual((concern["title"], concern["advice"]), (topic.title, topic.advice))

    def test_removed_reviews_drop_the_topic_immediately(self):
        changes = {
            "rejected": {"REVW_STATUS": "rejected"},
            "flagged": {"REVW_IS_DEVICE_ABUSE_FLAGGED": True},
            "duplicate": {"REVW_RELIABILITY_REASONS": ["duplicate_content"]},
            "too old": {"REVW_CREATED_AT": self.NOW - timedelta(days=31)},
        }
        reviews = self.add_reviews(6)
        self.save_topics({review: ["price"] if index < 3 else [] for index, review in enumerate(reviews)})
        for name, change in changes.items():
            with self.subTest(change=name):
                self.assertEqual(self.shown(), [("price", 3)])
                original = {field: getattr(reviews[0], field) for field in change}
                self.change(reviews[0], **change)
                report = self.report()
                self.assertEqual((report["state"], report["concerns"]), ("no_repeated_concern", []))
                self.assertEqual(report["checked_review_count"], 5)
                self.change(reviews[0], **original)

    def test_deleted_review_drops_the_topic_immediately(self):
        reviews = self.add_reviews(6)
        self.save_topics({review: ["price"] if index < 3 else [] for index, review in enumerate(reviews)})
        Review.objects.filter(pk=reviews[0].pk).delete()
        self.assertEqual(self.report()["state"], "no_repeated_concern")

    def test_pending_dispute_hides_and_dismissal_restores_without_a_new_update(self):
        reviews = self.add_reviews(6)
        self.save_topics({review: ["price"] if index < 3 else [] for index, review in enumerate(reviews)})
        dispute = MerchantReviewDispute.objects.create(
            REVW_ID=reviews[0], BUSN_ID=self.business_a, USER_ID=self.merchant_a,
            MRDSP_REASON="fake_review", MRDSP_DESCRIPTION="Fixture", MRDSP_ORIGINAL_REVIEW_ID=reviews[0].pk,
            MRDSP_ORIGINAL_BUSINESS_ID=self.business_a.pk, MRDSP_ORIGINAL_MERCHANT_ID=self.merchant_a.pk,
        )
        self.assertEqual(self.shown(), [])
        MerchantReviewDispute.objects.filter(pk=dispute.pk).update(MRDSP_STATUS="dismissed")
        self.assertEqual(self.report()["state"], "ready")
        self.assertEqual(self.shown(), [("price", 3)])

    def test_edited_review_stops_counting_and_marks_the_report_outdated(self):
        reviews = self.save_counts(price=3)
        self.change(reviews[0], REVW_TEXT="Everything is good now")
        report = self.report()
        self.assertEqual((report["state"], report["concerns"]), ("outdated", []))
        self.assertEqual((report["eligible_review_count"], report["checked_review_count"]), (5, 4))

    def test_new_review_keeps_the_old_result_as_outdated(self):
        self.save_counts(price=3)
        self.add_reviews(1)
        report = self.report()
        self.assertEqual((report["state"], report["eligible_review_count"], report["checked_review_count"]),
                         ("outdated", 6, 5))
        self.assertEqual(report["concerns"][0]["topic"], "price")

    def test_changed_instructions_mark_the_report_outdated(self):
        self.save_counts(price=3)
        with override_settings(GEMINI_KEYWORD_MODEL="another-model"):
            self.assertEqual(self.report()["state"], "outdated")

    def test_four_reviews_are_not_enough_and_five_are(self):
        reviews = self.add_reviews(4)
        self.save_topics({review: ["price"] for review in reviews})
        report = self.report()
        self.assertEqual((report["state"], report["eligible_review_count"], report["concerns"]),
                         ("not_enough_reviews", 4, []))
        self.add_reviews(1)
        self.assertEqual(self.report()["state"], "outdated")

    def test_preparing_and_failed_before_the_first_result(self):
        self.add_reviews(5)
        self.assertEqual(self.report()["state"], "preparing")
        record = BusinessRepeatedConcern.objects.create(
            BUSN_ID=self.business_a, BRCN_ATTEMPTS=2, BRCN_ATTEMPT_DATE=self.NOW.date(),
        )
        self.assertEqual(self.report()["state"], "preparing")
        record.BRCN_ATTEMPTS = 3
        record.BRCN_LEASE_UNTIL = self.NOW + timedelta(minutes=5)
        record.save()
        self.assertEqual(self.report()["state"], "preparing")
        record.BRCN_LEASE_UNTIL = None
        record.save()
        self.assertEqual(self.report()["state"], "failed")
        self.assertEqual(self.report(now=self.NOW + timedelta(days=1))["state"], "preparing")

    def test_failed_update_keeps_an_older_result(self):
        self.save_counts(price=3)
        self.add_reviews(1)
        BusinessRepeatedConcern.objects.update(BRCN_ATTEMPTS=3, BRCN_ATTEMPT_DATE=self.NOW.date())
        self.assertEqual(self.report()["state"], "outdated")
        self.assertEqual(self.shown(), [("price", 3)])

    def test_feature_is_off_by_setting_or_when_not_on_the_list(self):
        self.save_counts(price=3)
        for off in (
            {"REPEATED_CONCERNS_ENABLED": False},
            {"REPEATED_CONCERNS_BUSINESS_IDS": frozenset()},
            {"REPEATED_CONCERNS_BUSINESS_IDS": frozenset({self.business_b.pk})},
        ):
            with self.subTest(off=off), override_settings(**off), self.assertNumQueries(0):
                report = self.report()
                self.assertEqual((report["state"], report["eligible_review_count"], report["concerns"]),
                                 ("feature_off", None, []))

    def test_only_one_hundred_of_more_reviews_are_needed(self):
        author_reviews = self.add_reviews(101)
        checked = [review for index, review in enumerate(author_reviews) if index != 99]
        self.save_topics({review: [] for review in checked})
        report = self.report()
        self.assertEqual((report["state"], report["eligible_review_count"], report["checked_review_count"]),
                         ("no_repeated_concern", 101, 100))

    def test_period_uses_philippine_dates(self):
        late_utc = self.NOW.replace(hour=17)
        self.assertEqual(self.report(now=late_utc)["period"]["end_date"], (late_utc + timedelta(days=1)).date())
