from decimal import Decimal

from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

from .admin_limit_definitions import MAXIMUM_ADMIN_LIMIT, STARTING_ADMIN_LIMIT
from .analytics_policy_models import AnalyticsPolicyConfiguration  # noqa: F401

ZERO = Decimal("0.00")
ONE = Decimal("1.00")


class DiscoveryAlgorithmConfiguration(models.Model):
    """The authoritative configuration for the Discovery Algorithm."""

    DAC_ID = models.PositiveSmallIntegerField(
        primary_key=True,
        default=1,
        editable=False,
    )

    DAC_SPECIALTY_SCORE_WEIGHT = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.80"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )

    DAC_VISIBILITY_GAP_WEIGHT = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.20"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )

    DAC_HIDDEN_GEM_MIN_SPECIALTY_SCORE = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.10"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )
    DAC_HIDDEN_GEM_MIN_VISIBILITY_GAP = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.50"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )

    DAC_DECAY_RATE = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.10"),
        validators=[
            MinValueValidator(
                Decimal("0.00001"),
            ),
        ],
    )

    DAC_REPUTATION_BASELINE = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.20"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )

    DAC_VOUCH_REPUTATION_REWARD = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.01"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )

    DAC_REVIEW_REPUTATION_REWARD = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.03"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )

    DAC_REVIEW_PHOTO_REPUTATION_REWARD = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.05"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )

    DAC_APPROVED_REPORT_REPUTATION_REWARD = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.02"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )

    DAC_CONFIRMED_VIOLATION_REPUTATION_PENALTY = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.10"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )

    DAC_VOUCH_ONLY_REPUTATION_CAP = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.40"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )

    DAC_MIN_CATEGORY_COMPARISON_SIZE = models.PositiveIntegerField(
        default=5,
        validators=[
            MinValueValidator(1),
        ],
    )

    DAC_MIN_CLUSTER_COMPARISON_SIZE = models.PositiveIntegerField(
        default=5,
        validators=[
            MinValueValidator(1),
        ],
    )

    DAC_VISIBILITY_WINDOW_DAYS = models.PositiveIntegerField(
        default=30,
        validators=[
            MinValueValidator(1),
        ],
    )

    DAC_IMPRESSION_WEIGHT = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.60"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )

    DAC_PROFILE_VISIT_WEIGHT = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.20"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )

    DAC_SAVE_WEIGHT = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.20"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )

    DAC_CREATED_AT = models.DateTimeField(
        auto_now_add=True,
    )

    DAC_UPDATED_AT = models.DateTimeField(
        auto_now=True,
    )

    class Meta:
        db_table = "DISCOVERY_ALGORITHM_CONFIGURATION"
        constraints = [  # noqa: RUF012
            models.CheckConstraint(
                condition=models.Q(
                    DAC_ID=1,
                ),
                name="discovery_algorithm_configuration_singleton",
            ),
        ]

    def clean(self):
        super().clean()

        discovery_weight_total = (
            self.DAC_SPECIALTY_SCORE_WEIGHT
            + self.DAC_VISIBILITY_GAP_WEIGHT
        )

        if discovery_weight_total != ONE:
            raise ValidationError(
                {
                    "DAC_VISIBILITY_GAP_WEIGHT": (
                        "Specialty Score and Visibility Gap weights "
                        "must sum to 1."
                    ),
                },
            )

        visibility_weight_total = (
            self.DAC_IMPRESSION_WEIGHT
            + self.DAC_PROFILE_VISIT_WEIGHT
            + self.DAC_SAVE_WEIGHT
        )

        if visibility_weight_total != ONE:
            raise ValidationError(
                {
                    "DAC_SAVE_WEIGHT": (
                        "Impression, profile visit, and save weights "
                        "must sum to 1."
                    ),
                },
            )

    def __str__(self):
        return "Discovery Algorithm Configuration"


class RecommendationAlgorithmConfiguration(models.Model):
    """The authoritative singleton configuration for recommendations."""

    RAC_ID = models.PositiveSmallIntegerField(
        primary_key=True,
        default=1,
        editable=False,
    )
    RAC_CLUSTER_WEIGHT = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("1.00000"),
        validators=[
            MinValueValidator(
                Decimal("0.00001"),
            ),
        ],
    )
    RAC_CATEGORY_WEIGHT = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("2.00000"),
        validators=[
            MinValueValidator(
                Decimal("0.00001"),
            ),
        ],
    )
    RAC_SPECIALTY_TAG_WEIGHT = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("3.00000"),
        validators=[
            MinValueValidator(
                Decimal("0.00001"),
            ),
        ],
    )
    RAC_PROFILE_VISIT_STRENGTH = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("1.00000"),
        validators=[
            MinValueValidator(ZERO),
        ],
    )
    RAC_POCKET_STRENGTH = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("3.00000"),
        validators=[
            MinValueValidator(ZERO),
        ],
    )
    RAC_SPECIALTY_VOUCH_STRENGTH = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("3.00000"),
        validators=[
            MinValueValidator(ZERO),
        ],
    )
    RAC_HIGH_MATCH_THRESHOLD = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.70000"),
        validators=[
            MinValueValidator(ZERO),
            MaxValueValidator(ONE),
        ],
    )
    RAC_MODERATE_MATCH_THRESHOLD = models.DecimalField(
        max_digits=6,
        decimal_places=5,
        default=Decimal("0.40000"),
        validators=[
            MinValueValidator(Decimal("0.00001")),
            MaxValueValidator(ONE),
        ],
    )
    RAC_CREATED_AT = models.DateTimeField(auto_now_add=True)
    RAC_UPDATED_AT = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "RECOMMENDATION_ALGORITHM_CONFIGURATION"
        constraints = [  # noqa: RUF012
            models.CheckConstraint(
                condition=models.Q(RAC_ID=1),
                name="recommendation_algorithm_configuration_singleton",
            ),
        ]

    def clean(self):
        super().clean()

        if self.RAC_HIGH_MATCH_THRESHOLD <= self.RAC_MODERATE_MATCH_THRESHOLD:
            raise ValidationError(
                {
                    "RAC_HIGH_MATCH_THRESHOLD": (
                        "High match threshold must be greater than "
                        "moderate match threshold."
                    ),
                },
            )

    def __str__(self):
        return "Recommendation Algorithm Configuration"


class AdminLimitConfiguration(models.Model):
    """The authoritative singleton limit on Admin accounts that hold a seat."""

    ALC_ID = models.PositiveSmallIntegerField(
        primary_key=True,
        default=1,
        editable=False,
    )
    ALC_LIMIT = models.PositiveSmallIntegerField(
        default=STARTING_ADMIN_LIMIT,
        validators=[
            MinValueValidator(1),
            MaxValueValidator(MAXIMUM_ADMIN_LIMIT),
        ],
    )
    ALC_CREATED_AT = models.DateTimeField(auto_now_add=True)
    ALC_UPDATED_AT = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "ADMIN_LIMIT_CONFIGURATION"
        constraints = [  # noqa: RUF012
            models.CheckConstraint(
                condition=models.Q(ALC_ID=1),
                name="admin_limit_configuration_singleton",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    ALC_LIMIT__gte=1,
                    ALC_LIMIT__lte=MAXIMUM_ADMIN_LIMIT,
                ),
                name="admin_limit_configuration_range",
            ),
        ]

    def __str__(self):
        return "Admin Limit Configuration"
