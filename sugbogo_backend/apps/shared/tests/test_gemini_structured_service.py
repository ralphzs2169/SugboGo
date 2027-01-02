from unittest.mock import patch

from django.test import SimpleTestCase, override_settings

from apps.shared.services.gemini_structured_service import GeminiStructuredService


@override_settings(GEMINI_API_KEY="test-only", GEMINI_TIMEOUT_SECONDS=5)
class GeminiStructuredServiceTests(SimpleTestCase):
    """Protect the answer-size limit that existing features rely on."""

    def sent_limit(self, **options):
        with patch("google.genai.Client") as client:
            call = client.return_value.__enter__.return_value.models.generate_content
            call.return_value.text = "{}"
            GeminiStructuredService.generate(
                model="test-model", instruction="Test", evidence={}, schema={"type": "object"}, **options,
            )
        return call.call_args.kwargs["config"].max_output_tokens

    def test_default_answer_limit_stays_1024(self):
        self.assertEqual(self.sent_limit(), 1024)

    def test_a_feature_may_ask_for_a_larger_limit(self):
        self.assertEqual(self.sent_limit(max_output_tokens=8192), 8192)
