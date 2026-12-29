from django.conf import settings
from django.db import models


class BusinessEmailVerification(models.Model):
    """One emailed code proving that a merchant can read a business email address."""

    class Purpose(models.TextChoices):
        APPLICATION = "application", "Merchant application"
        BUSINESS = "business", "Approved business"

    class Status(models.TextChoices):
        PENDING = "pending", "Waiting for the code"
        VERIFIED = "verified", "Code accepted, not yet saved"
        USED = "used", "Saved"
        CANCELLED = "cancelled", "Replaced or locked"

    BEVR_ID = models.AutoField(primary_key=True)

    # An account has one application and one business, so user + purpose names the target.
    USER_ID = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        db_column="USER_ID",
        related_name="business_email_verifications",
    )
    BEVR_PURPOSE = models.CharField(max_length=20, choices=Purpose.choices)
    BEVR_EMAIL = models.EmailField()
    BEVR_CODE_HASH = models.CharField(max_length=64)
    BEVR_STATUS = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PENDING,
    )
    BEVR_WRONG_TRIES = models.PositiveSmallIntegerField(default=0)
    BEVR_SENT_AT = models.DateTimeField()
    BEVR_EXPIRES_AT = models.DateTimeField()
    BEVR_VERIFIED_AT = models.DateTimeField(blank=True, null=True)

    class Meta:
        db_table = "BUSINESS_EMAIL_VERIFICATION"
        indexes = [
            models.Index(fields=["USER_ID", "BEVR_SENT_AT"], name="bevr_user_sent_idx"),
            models.Index(fields=["BEVR_EMAIL", "BEVR_SENT_AT"], name="bevr_email_sent_idx"),
        ]
