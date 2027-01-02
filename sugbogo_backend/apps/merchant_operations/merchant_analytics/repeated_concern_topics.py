"""The only copy of the Repeated concerns topics and the team's fixed advice."""

from dataclasses import dataclass


@dataclass(frozen=True)
class RepeatedConcernTopic:
    """Hold one topic that a merchant may see, with its fixed advice."""

    code: str
    title: str
    advice: str


# This order is also the fixed tie order: the earlier topic wins an equal count.
REPEATED_CONCERN_TOPICS = (
    RepeatedConcernTopic(
        code="slow_service",
        title="Slow service",
        advice="Check your busiest hours and consider adding help.",
    ),
    RepeatedConcernTopic(
        code="staff_attitude",
        title="Staff attitude",
        advice="Talk with your team about greeting and helping customers.",
    ),
    RepeatedConcernTopic(
        code="price",
        title="Price",
        advice="Show clear, updated prices so customers know what to expect.",
    ),
    RepeatedConcernTopic(
        code="cleanliness",
        title="Cleanliness",
        advice="Review your cleaning schedule, especially at busy times.",
    ),
    RepeatedConcernTopic(
        code="product_or_food_quality",
        title="Product or food quality",
        advice="Check which item customers mention and how it is prepared.",
    ),
    RepeatedConcernTopic(
        code="wrong_information",
        title="Wrong information",
        advice="Update your hours, photos and description.",
    ),
    RepeatedConcernTopic(
        code="hard_to_find",
        title="Hard to find",
        advice="Check your map pin and add a nearby landmark.",
    ),
    RepeatedConcernTopic(
        code="safety",
        title="Safety",
        advice="Check the area customers mention as soon as you can.",
    ),
    RepeatedConcernTopic(
        code="booking_problems",
        title="Booking problems",
        advice="Review how you confirm bookings and tell customers about changes.",
    ),
    RepeatedConcernTopic(
        code="space_and_facilities",
        title="Space and facilities",
        advice="Check if your seating, parking or other facilities meet customers' needs.",
    ),
)

# Internal answers only. They have no title or advice, so they cannot be shown.
OTHER = "other"
NO_PROBLEM = "no_problem"
INTERNAL_TOPIC_CODES = (OTHER, NO_PROBLEM)

ALLOWED_TOPIC_CODES = (
    *(topic.code for topic in REPEATED_CONCERN_TOPICS),
    *INTERNAL_TOPIC_CODES,
)
