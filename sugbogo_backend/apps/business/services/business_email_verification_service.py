import secrets
from datetime import timedelta
from math import ceil

from django.db import transaction
from django.utils import timezone
from django.utils.crypto import constant_time_compare, salted_hmac
from rest_framework.exceptions import (
    APIException,
    NotFound,
    PermissionDenied,
    Throttled,
    ValidationError,
)

from apps.authentication.services.email_service import EmailService
from apps.business.models import Business, BusinessEmailVerification
from apps.users.models import User


class BusinessEmailNotSent(APIException):
    """Tell the merchant plainly that no email went out."""

    status_code = 503
    default_detail = "The email was not sent. Please try again."
    default_code = "business_email_not_sent"


class BusinessEmailVerificationService:
    """Proves a merchant can read a business email by sending it a 6-digit code."""

    CODE_LIFETIME = timedelta(minutes=10)
    RESEND_WAIT = timedelta(seconds=60)
    MAX_WRONG_TRIES = 5
    MAX_SENDS_PER_HOUR = 5

    Purpose = BusinessEmailVerification.Purpose
    Status = BusinessEmailVerification.Status

    @staticmethod
    def normalize(email):
        """Trim the address and lower-case only its domain."""
        return User.objects.normalize_email((email or "").strip())

    @staticmethod
    def _hash(user_id, purpose, email, code):
        """Tie the stored code to its owner, target and exact address."""
        return salted_hmac(
            "sugbogo.business_email.code",
            f"{user_id}:{purpose}:{email}:{code}",
            algorithm="sha256",
        ).hexdigest()

    @staticmethod
    def _lock_target(user, purpose):
        """Lock the account, then return its editable application identity or business."""
        account = User.objects.select_for_update().get(pk=user.pk)

        if purpose == BusinessEmailVerification.Purpose.BUSINESS:
            business = Business.objects.select_for_update().filter(USER_ID=account).first()
            if business is None:
                raise NotFound("Your business could not be found.")
            if business.BUSN_STATUS != Business.BusinessStatus.ACTIVE:
                raise PermissionDenied(
                    "Business information cannot be edited while your business is suspended.",
                )
            return business

        # Imported here because the application services also use this service.
        from apps.merchant_application.models import MerchantApplication
        from apps.merchant_application.services.application_service import ApplicationService

        application = (
            MerchantApplication.objects.select_for_update().filter(USER_ID=account).first()
        )
        if application is None:
            return None
        ApplicationService.validate_application_editable(application)
        return getattr(application, "identity", None)

    @classmethod
    def _enforce_send_limits(cls, user, email, now):
        """Allow one code a minute and a few an hour, per account and per address."""
        for sent in (
            BusinessEmailVerification.objects.filter(USER_ID=user),
            BusinessEmailVerification.objects.filter(BEVR_EMAIL__iexact=email),
        ):
            times = list(
                sent.filter(BEVR_SENT_AT__gt=now - timedelta(hours=1))
                .order_by("-BEVR_SENT_AT")
                .values_list("BEVR_SENT_AT", flat=True)[:cls.MAX_SENDS_PER_HOUR]
            )
            wait = timedelta()
            if len(times) == cls.MAX_SENDS_PER_HOUR:
                wait = times[-1] + timedelta(hours=1) - now
            elif times:
                wait = times[0] + cls.RESEND_WAIT - now
            if wait > timedelta():
                raise Throttled(wait=ceil(wait.total_seconds()))

    @classmethod
    @transaction.atomic
    def send_code(cls, *, user, purpose, email):
        """Replace any earlier code and email a new one; a failed send changes nothing."""
        email = cls.normalize(email)
        cls._lock_target(user, purpose)
        now = timezone.now()
        cls._enforce_send_limits(user, email, now)

        BusinessEmailVerification.objects.filter(
            USER_ID=user,
            BEVR_PURPOSE=purpose,
            BEVR_STATUS__in=(cls.Status.PENDING, cls.Status.VERIFIED),
        ).update(BEVR_STATUS=cls.Status.CANCELLED)

        code = f"{secrets.randbelow(1_000_000):06d}"
        BusinessEmailVerification.objects.create(
            USER_ID=user,
            BEVR_PURPOSE=purpose,
            BEVR_EMAIL=email,
            BEVR_CODE_HASH=cls._hash(user.pk, purpose, email, code),
            BEVR_SENT_AT=now,
            BEVR_EXPIRES_AT=now + cls.CODE_LIFETIME,
        )
        try:
            EmailService.send_business_email_code(
                email,
                code,
                int(cls.CODE_LIFETIME.total_seconds() // 60),
            )
        except Exception as exc:
            raise BusinessEmailNotSent() from exc

        return {"email": email, "resend_in": int(cls.RESEND_WAIT.total_seconds())}

    @classmethod
    def confirm_code(cls, *, user, purpose, email, code):
        """Accept a correct code once, then mark or switch the business email."""
        email = cls.normalize(email)
        # The wrong-try count must be saved, so errors are raised after this block.
        with transaction.atomic():
            error = cls._confirm(user, purpose, email, code)
        if error:
            raise ValidationError({"code": [error]})
        return {"email": email, "verified": True}

    @classmethod
    def _confirm(cls, user, purpose, email, code):
        """Check the current code under lock and return a message when it is refused."""
        target = cls._lock_target(user, purpose)
        now = timezone.now()
        pending = (
            BusinessEmailVerification.objects.select_for_update()
            .filter(
                USER_ID=user,
                BEVR_PURPOSE=purpose,
                BEVR_EMAIL=email,
                BEVR_STATUS=cls.Status.PENDING,
                BEVR_EXPIRES_AT__gt=now,
            )
            .first()
        )
        if pending is None:
            return "This code no longer works. Send a new code."

        if not constant_time_compare(
            pending.BEVR_CODE_HASH,
            cls._hash(user.pk, purpose, email, code),
        ):
            pending.BEVR_WRONG_TRIES += 1
            left = cls.MAX_WRONG_TRIES - pending.BEVR_WRONG_TRIES
            if left <= 0:
                pending.BEVR_STATUS = cls.Status.CANCELLED
            pending.save(update_fields=["BEVR_WRONG_TRIES", "BEVR_STATUS"])
            if left <= 0:
                return "Too many wrong tries. Send a new code."
            return "That code is incorrect. Check the email and try again."

        pending.BEVR_VERIFIED_AT = now
        pending.BEVR_STATUS = cls.Status.VERIFIED

        if purpose == cls.Purpose.BUSINESS:
            target.BUSN_EMAIL = email
            target.BUSN_EMAIL_VERIFIED_AT = now
            target.save(
                update_fields=["BUSN_EMAIL", "BUSN_EMAIL_VERIFIED_AT", "BUSN_UPDATED_AT"],
            )
            pending.BEVR_STATUS = cls.Status.USED
        elif target is not None and cls.normalize(target.MIDN_BUSINESS_EMAIL) == email:
            target.MIDN_BUSINESS_EMAIL_VERIFIED_AT = now
            target.save(update_fields=["MIDN_BUSINESS_EMAIL_VERIFIED_AT", "MIDN_UPDATED_AT"])
            pending.BEVR_STATUS = cls.Status.USED

        pending.save(update_fields=["BEVR_STATUS", "BEVR_VERIFIED_AT"])
        return None

    @classmethod
    def use_application_proof(cls, user, email):
        """Return when this address was verified before its application was saved, once."""
        proof = (
            BusinessEmailVerification.objects.select_for_update()
            .filter(
                USER_ID=user,
                BEVR_PURPOSE=cls.Purpose.APPLICATION,
                BEVR_EMAIL=email,
                BEVR_STATUS=cls.Status.VERIFIED,
            )
            .first()
        )
        if proof is None:
            return None
        proof.BEVR_STATUS = cls.Status.USED
        proof.save(update_fields=["BEVR_STATUS"])
        return proof.BEVR_VERIFIED_AT
