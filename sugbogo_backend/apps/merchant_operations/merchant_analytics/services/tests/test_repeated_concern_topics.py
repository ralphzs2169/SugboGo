from django.test import SimpleTestCase

from ...repeated_concern_topics import (
    ALLOWED_TOPIC_CODES,
    INTERNAL_TOPIC_CODES,
    REPEATED_CONCERN_TOPICS,
)


class RepeatedConcernTopicsTests(SimpleTestCase):
    """Protect the approved wording, its order, and the internal-only answers."""

    APPROVED = [
        ("slow_service", "Slow service", "Check your busiest hours and consider adding help."),
        ("staff_attitude", "Staff attitude", "Talk with your team about greeting and helping customers."),
        ("price", "Price", "Show clear, updated prices so customers know what to expect."),
        ("cleanliness", "Cleanliness", "Review your cleaning schedule, especially at busy times."),
        (
            "product_or_food_quality", "Product or food quality",
            "Check which item customers mention and how it is prepared.",
        ),
        ("wrong_information", "Wrong information", "Update your hours, photos and description."),
        ("hard_to_find", "Hard to find", "Check your map pin and add a nearby landmark."),
        ("safety", "Safety", "Check the area customers mention as soon as you can."),
        ("booking_problems", "Booking problems", "Review how you confirm bookings and tell customers about changes."),
        (
            "space_and_facilities", "Space and facilities",
            "Check if your seating, parking or other facilities meet customers' needs.",
        ),
    ]

    def test_topics_advice_and_tie_order_match_the_approved_wording(self):
        actual = [(topic.code, topic.title, topic.advice) for topic in REPEATED_CONCERN_TOPICS]
        self.assertEqual(actual, self.APPROVED)

    def test_other_and_no_problem_are_internal_only(self):
        self.assertEqual(INTERNAL_TOPIC_CODES, ("other", "no_problem"))
        shown = {topic.code for topic in REPEATED_CONCERN_TOPICS}
        self.assertTrue(shown.isdisjoint(INTERNAL_TOPIC_CODES))

    def test_allowed_answers_are_the_ten_topics_and_two_internal_codes(self):
        self.assertEqual(len(ALLOWED_TOPIC_CODES), 12)
        self.assertEqual(len(set(ALLOWED_TOPIC_CODES)), 12)
