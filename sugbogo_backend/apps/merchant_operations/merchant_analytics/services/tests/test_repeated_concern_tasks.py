from unittest.mock import patch

from django.core.exceptions import ImproperlyConfigured
from django.test import SimpleTestCase, TestCase, override_settings

from config.celery import app
from core.tests import test_production_settings

from ...tasks import schedule_repeated_concerns, update_repeated_concerns
from .repeated_concern_fixtures import RepeatedConcernFixtures

TIMER = "schedule-repeated-concerns"
SERVICE = "apps.merchant_operations.merchant_analytics.tasks.RepeatedConcernUpdateService"


class RepeatedConcernTaskTests(RepeatedConcernFixtures, TestCase):
    """Check the background tasks without Redis or a worker."""

    def test_timer_sends_one_expiring_job_per_selected_business(self):
        with patch.object(update_repeated_concerns, "apply_async") as send:
            self.assertEqual(schedule_repeated_concerns(), 1)
        send.assert_called_once_with((self.business_a.pk,), expires=300)

    def test_tasks_do_nothing_while_off(self):
        self.add_reviews(5)
        with (
            override_settings(REPEATED_CONCERNS_ENABLED=False),
            patch.object(update_repeated_concerns, "apply_async") as send,
            self.assertNumQueries(0),
        ):
            self.assertEqual(schedule_repeated_concerns(), 0)
            self.assertEqual(update_repeated_concerns(self.business_a.pk), "feature_off")
        send.assert_not_called()

    def test_update_task_uses_the_service(self):
        with patch(f"{SERVICE}.update", return_value="updated") as update:
            self.assertEqual(update_repeated_concerns(5), "updated")
        update.assert_called_once_with(5)


class RepeatedConcernSettingsTests(SimpleTestCase):
    """Load the real settings file with a test-only environment."""

    def load(self, **values):
        return test_production_settings.ProductionSettingsTests().load_settings(values)

    def test_off_by_default_with_no_businesses_and_no_timer(self):
        loaded = self.load()
        self.assertIs(loaded["REPEATED_CONCERNS_ENABLED"], False)
        self.assertEqual(loaded["REPEATED_CONCERNS_BUSINESS_IDS"], frozenset())
        self.assertNotIn(TIMER, loaded["CELERY_BEAT_SCHEDULE"])

    def test_turned_on_for_selected_businesses(self):
        loaded = self.load(REPEATED_CONCERNS_ENABLED="True", REPEATED_CONCERNS_BUSINESS_IDS="4, 9")
        self.assertIs(loaded["REPEATED_CONCERNS_ENABLED"], True)
        self.assertEqual(loaded["REPEATED_CONCERNS_BUSINESS_IDS"], frozenset({4, 9}))
        timer = loaded["CELERY_BEAT_SCHEDULE"][TIMER]
        self.assertEqual(timer["schedule"], 300.0)
        app.loader.import_default_modules()
        self.assertIn(timer["task"], app.tasks)

    def test_typing_mistakes_stop_the_server_from_starting(self):
        for values in (
            {"REPEATED_CONCERNS_ENABLED": "yes"},
            {"REPEATED_CONCERNS_BUSINESS_IDS": "4,abc"},
            {"REPEATED_CONCERNS_BUSINESS_IDS": "0"},
        ):
            with self.subTest(values=values), self.assertRaises(ImproperlyConfigured):
                self.load(**values)
