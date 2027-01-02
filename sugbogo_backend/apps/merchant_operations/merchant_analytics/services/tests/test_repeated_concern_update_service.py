import json
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Event
from unittest.mock import patch

from django.db import connections
from django.test import TestCase, TransactionTestCase, override_settings

from apps.reviews.models import Review
from apps.shared.services.gemini_structured_service import PermanentGenerationError, TransientGenerationError

from ...models import BusinessRepeatedConcern
from ..repeated_concern_report_service import RepeatedConcernReportService
from ..repeated_concern_update_service import RepeatedConcernUpdateService
from .repeated_concern_fixtures import RepeatedConcernFixtures

MODULE = "apps.merchant_operations.merchant_analytics.services.repeated_concern_update_service"


class UpdateFixtures(RepeatedConcernFixtures):
    """Use a fake Gemini and a movable clock."""

    def setUp(self):
        super().setUp()
        self.now = self.NOW
        clock = patch(f"{MODULE}.timezone.now", side_effect=lambda: self.now)
        clock.start()
        self.addCleanup(clock.stop)
        self.topics = ["slow_service"]
        fake = patch(f"{MODULE}.GeminiStructuredService.generate", side_effect=self.fake_answer)
        self.gemini = fake.start()
        self.addCleanup(fake.stop)

    def fake_answer(self, *, evidence, **options):
        """Give every sent review the same topics."""
        return json.dumps({"reviews": [{"n": item["n"], "topics": self.topics} for item in evidence["reviews"]]}), {}

    def update(self):
        return RepeatedConcernUpdateService.update(self.business_a.pk)

    def record(self):
        return BusinessRepeatedConcern.objects.get(BUSN_ID=self.business_a)

    def sent_texts(self):
        return [item["text"] for item in self.gemini.call_args.kwargs["evidence"]["reviews"]]


class RepeatedConcernUpdateTests(UpdateFixtures, TestCase):
    """Prove when Gemini may be called and what is saved."""

    def test_success_is_saved_and_reported(self):
        reviews = self.add_reviews(5)
        self.assertEqual(self.update(), "updated")
        record = self.record()
        self.assertEqual(set(record.BRCN_SORTED_REVIEWS), {str(review.pk) for review in reviews})
        self.assertEqual((record.BRCN_ELIGIBLE_COUNT, record.BRCN_CHECKED_COUNT, record.BRCN_ATTEMPTS), (5, 5, 1))
        self.assertEqual(record.BRCN_SUCCEEDED_AT, self.NOW)
        self.assertEqual(record.BRCN_COVERAGE_START, self.NOW - timedelta(days=30))
        self.assertIsNone(record.BRCN_LEASE_TOKEN)
        report = RepeatedConcernReportService.get_report(self.business_a.pk, now=self.now)
        self.assertEqual((report["state"], report["concerns"][0]["review_count"]), ("ready", 5))

    def test_review_text_and_contact_details_are_not_stored_or_sent(self):
        reviews = self.add_reviews(5)
        self.change(reviews[0], REVW_TEXT="Very slow, call 0917 123 4567")
        self.update()
        self.assertEqual(self.sent_texts()[0], "Very slow, call [phone]")
        saved = json.dumps(BusinessRepeatedConcern.objects.values().get(), default=str)
        for text in ("Very slow", "0917", "Fixture review"):
            self.assertNotIn(text, saved)
        sent = json.dumps(self.gemini.call_args.kwargs["evidence"])
        for private in (reviews[0].USER_ID.get_username(), "Merchant A", "Analytics"):
            self.assertNotIn(private, sent)

    def test_no_call_when_feature_is_off_or_business_is_not_selected(self):
        self.add_reviews(5)
        for off in (
            {"REPEATED_CONCERNS_ENABLED": False},
            {"REPEATED_CONCERNS_BUSINESS_IDS": frozenset()},
        ):
            with self.subTest(off=off), override_settings(**off):
                self.assertEqual(self.update(), "feature_off")
                self.assertEqual(RepeatedConcernUpdateService.due_business_ids(), [])
        self.gemini.assert_not_called()
        self.assertFalse(BusinessRepeatedConcern.objects.exists())

    def test_no_call_without_plus_or_for_a_missing_business(self):
        self.add_reviews(5)
        with override_settings(MERCHANT_PLUS_ENFORCED=True):
            self.assertEqual(self.update(), "no_plus_access")
        with override_settings(REPEATED_CONCERNS_BUSINESS_IDS=frozenset({999999})):
            self.assertEqual(RepeatedConcernUpdateService.update(999999), "missing")
        self.gemini.assert_not_called()

    def test_four_reviews_are_not_enough(self):
        self.add_reviews(4)
        self.assertEqual(self.update(), "not_enough_reviews")
        self.gemini.assert_not_called()

    def test_one_success_per_philippine_day(self):
        self.add_reviews(5)
        self.now = self.NOW.replace(hour=15, minute=50)  # 11:50 pm in Manila
        self.assertEqual(self.update(), "updated")
        self.add_reviews(1)
        self.now += timedelta(minutes=9)
        self.assertEqual(self.update(), "already_updated_today")
        self.assertEqual(RepeatedConcernUpdateService.due_business_ids(), [])
        self.now += timedelta(minutes=1)  # midnight in Manila, still the same UTC day
        self.assertEqual(RepeatedConcernUpdateService.due_business_ids(), [self.business_a.pk])
        self.assertEqual(self.update(), "updated")
        self.assertEqual(self.gemini.call_count, 2)

    def test_next_day_without_changes_makes_no_call(self):
        reviews = self.add_reviews(6)
        self.update()
        self.now += timedelta(days=1)
        self.assertEqual(self.update(), "no_changes")
        Review.objects.filter(pk=reviews[0].pk).delete()
        self.assertEqual(self.update(), "no_changes")
        self.assertEqual(self.gemini.call_count, 1)

    def test_only_new_and_edited_reviews_are_sent(self):
        reviews = self.add_reviews(6)
        self.update()
        self.change(reviews[1], REVW_TEXT="Edited text")
        self.change(self.add_reviews(1)[0], REVW_TEXT="New text")
        self.now += timedelta(days=1)
        self.topics = ["price"]
        self.assertEqual(self.update(), "updated")
        self.assertCountEqual(self.sent_texts(), ["Edited text", "New text"])
        saved = [item["topics"][0] for item in self.record().BRCN_SORTED_REVIEWS.values()]
        self.assertEqual((saved.count("slow_service"), saved.count("price")), (5, 2))

    def test_changed_model_sorts_every_review_again(self):
        self.add_reviews(5)
        self.update()
        self.now += timedelta(days=1)
        with override_settings(GEMINI_KEYWORD_MODEL="another-model"):
            self.assertEqual(self.update(), "updated")
        self.assertEqual(len(self.sent_texts()), 5)

    def test_at_most_one_hundred_reviews_are_sent(self):
        self.add_reviews(101)
        self.assertEqual(self.update(), "updated")
        self.assertEqual(len(self.sent_texts()), 100)
        self.assertEqual((self.record().BRCN_ELIGIBLE_COUNT, self.record().BRCN_CHECKED_COUNT), (101, 100))

    def test_three_tries_with_waiting_then_stop_until_tomorrow(self):
        self.add_reviews(5)
        self.gemini.side_effect = TransientGenerationError("provider_temporarily_unavailable")
        self.assertEqual(self.update(), "failed")
        self.assertEqual(self.record().BRCN_ERROR, "provider_temporarily_unavailable")
        self.now += timedelta(minutes=4, seconds=59)
        self.assertEqual(self.update(), "waiting_to_retry")
        self.assertEqual(RepeatedConcernUpdateService.due_business_ids(), [])
        self.now += timedelta(seconds=1)
        self.assertEqual(self.update(), "failed")
        self.now += timedelta(minutes=29)
        self.assertEqual(self.update(), "waiting_to_retry")
        self.now += timedelta(minutes=1)
        self.assertEqual(self.update(), "failed")
        self.now += timedelta(hours=5)
        self.assertEqual(self.update(), "tries_used_up")
        self.assertEqual(RepeatedConcernUpdateService.due_business_ids(), [])
        self.assertEqual(self.gemini.call_count, 3)
        self.now = self.NOW + timedelta(days=1)
        self.gemini.side_effect = self.fake_answer
        self.assertEqual(self.update(), "updated")
        self.assertEqual(self.record().BRCN_ATTEMPTS, 1)

    def test_setup_error_stops_until_tomorrow_at_once(self):
        self.add_reviews(5)
        self.gemini.side_effect = PermanentGenerationError("provider_not_configured")
        self.assertEqual(self.update(), "failed")
        self.now += timedelta(hours=2)
        self.assertEqual(self.update(), "tries_used_up")
        self.assertEqual(self.gemini.call_count, 1)

    def test_bad_answer_keeps_the_old_result(self):
        self.add_reviews(5)
        self.update()
        before = self.record().BRCN_SORTED_REVIEWS
        self.add_reviews(1)
        self.now += timedelta(days=1)
        for answer in ("not json", '{"reviews": []}', '{"reviews": [{"n": 1, "topics": ["made_up"]}]}'):
            with self.subTest(answer=answer):
                BusinessRepeatedConcern.objects.update(BRCN_ATTEMPTS=0, BRCN_RETRY_AT=None)
                self.gemini.side_effect = None
                self.gemini.return_value = (answer, {})
                self.assertEqual(self.update(), "failed")
                record = self.record()
                self.assertEqual((record.BRCN_SORTED_REVIEWS, record.BRCN_SUCCEEDED_AT), (before, self.NOW))

    def test_unexpected_error_does_not_store_or_log_its_message(self):
        self.add_reviews(5)
        self.gemini.side_effect = RuntimeError("secret review text")
        with self.assertLogs(MODULE, level="ERROR") as logs:
            self.assertEqual(self.update(), "failed")
        self.assertEqual(self.record().BRCN_ERROR, "unexpected_error")
        self.assertNotIn("secret", "".join(logs.output))

    def test_crashed_worker_counts_as_a_try_and_unlocks_after_ten_minutes(self):
        self.add_reviews(5)
        self.gemini.side_effect = SystemExit
        with self.assertRaises(SystemExit):
            self.update()
        self.assertEqual(self.update(), "locked")
        self.assertEqual(RepeatedConcernUpdateService.due_business_ids(), [])
        self.now += timedelta(minutes=10)
        self.gemini.side_effect = self.fake_answer
        self.assertEqual(self.update(), "updated")
        self.assertEqual(self.record().BRCN_ATTEMPTS, 2)

    def test_late_worker_cannot_overwrite_a_newer_result(self):
        self.add_reviews(5)

        def slow_answer(**options):
            self.now += timedelta(minutes=11)
            self.gemini.side_effect = self.fake_answer
            self.assertEqual(self.update(), "updated")
            self.topics = ["price"]
            return self.fake_answer(**options)

        self.gemini.side_effect = slow_answer
        self.assertEqual(self.update(), "replaced_by_another_worker")
        saved = [item["topics"] for item in self.record().BRCN_SORTED_REVIEWS.values()]
        self.assertEqual(saved, [["slow_service"]] * 5)

    def test_review_edited_during_the_call_is_not_counted(self):
        reviews = self.add_reviews(5)

        def edit_then_answer(**options):
            self.change(reviews[0], REVW_TEXT="Edited while waiting")
            return self.fake_answer(**options)

        self.gemini.side_effect = edit_then_answer
        self.assertEqual(self.update(), "updated")
        report = RepeatedConcernReportService.get_report(self.business_a.pk, now=self.now)
        self.assertEqual((report["state"], report["checked_review_count"]), ("outdated", 4))


class RepeatedConcernUpdateConcurrencyTests(UpdateFixtures, TransactionTestCase):
    """Use two real database connections for the lock."""

    def setUp(self):
        self.setUpTestData()
        super().setUp()

    def test_two_workers_make_one_call(self):
        self.add_reviews(5)
        started, finish = Event(), Event()

        def waiting_answer(**options):
            started.set()
            self.assertTrue(finish.wait(20))
            return self.fake_answer(**options)

        self.gemini.side_effect = waiting_answer

        def worker():
            try:
                return self.update()
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(worker)
            try:
                self.assertTrue(started.wait(20))
                self.assertEqual(self.update(), "locked")
            finally:
                finish.set()
            self.assertEqual(first.result(timeout=20), "updated")
        self.assertEqual(self.gemini.call_count, 1)
