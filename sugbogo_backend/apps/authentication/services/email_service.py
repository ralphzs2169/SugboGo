from django.conf import settings
import resend
from django.core.mail import EmailMultiAlternatives, get_connection
from django.template.loader import render_to_string
from typing import Any
import logging

from apps.authentication.constants import Platform
from apps.authentication.services.admin_invitation_service import (
    AdminInvitationService,
)
from apps.authentication.services.verification_service import EmailVerificationService
from apps.authentication.services.password_reset_service import PasswordResetService



logger = logging.getLogger(__name__)



class EmailService:
    """Service for sending transactional emails via Resend."""

    @staticmethod
    def send_email_change_verification(user, recipient, verification_link):
        """Sends new-address proof without changing the account's current email."""
        return EmailService.send_email(
            subject="Confirm your SugboGo email change",
            recipient=recipient,
            html_template_name="emails/change_email.html",
            text_template_name="emails/change_email.txt",
            context={
                "user": user,
                "verification_link": verification_link,
                "expiry_minutes": settings.EMAIL_CHANGE_TIMEOUT_SECONDS // 60,
            },
        )

    @staticmethod
    def send_email_changed_notice(user, previous_email):
        """Notifies the previous inbox after a verified email change is committed."""
        return EmailService.send_email(
            subject="Your SugboGo email address changed",
            recipient=previous_email,
            html_template_name="emails/email_changed.html",
            text_template_name="emails/email_changed.txt",
            context={"user": user},
        )

    @staticmethod
    def send_email(
        subject: str,
        recipient: str,
        html_template_name: str,
        text_template_name: str | None = None,
        context: dict[str, Any] | None = None,
    ) -> Any :
        """
        Send a transactional email using Resend.

        Args:
            subject: Email subject.
            recipient: Recipient email address.
            html_template_name: Path to the HTML email template.
            text_template_name: Optional path to the plain-text email template.
            context: Context passed to the email templates.
        """
        context = context or {}

        html = render_to_string(
            html_template_name,
            context,
        )

        text = None

        if text_template_name:
            text = render_to_string(
                text_template_name,
                context,
            )

        params = {
            "from": settings.DEFAULT_FROM_EMAIL,
            "to": [recipient],
            "subject": subject,
            "html": html,
        }

        if text:
            params["text"] = text

        if settings.LOCAL_EMAIL_DIR:
            return EmailService._save_locally(params)

        try:
            if (
                not settings.RESEND_API_KEY
                or not settings.RESEND_API_KEY.strip()
            ):
                raise ValueError("RESEND_API_KEY is not configured.")

            resend.api_key = settings.RESEND_API_KEY
            return resend.Emails.send(params)

        except Exception:
            logger.exception(
                "Failed to send email to %s",
                recipient,
            )
            raise
            
    
    @staticmethod
    def _save_locally(params):
        """Write the message to the local testing folder; nothing leaves the computer."""
        message = EmailMultiAlternatives(
            params["subject"],
            params.get("text", ""),
            params["from"],
            params["to"],
            connection=get_connection(
                "django.core.mail.backends.filebased.EmailBackend",
                file_path=settings.LOCAL_EMAIL_DIR,
            ),
        )
        message.attach_alternative(params["html"], "text/html")
        return message.send()

    @staticmethod
    def send_business_email_code(recipient, code, expiry_minutes):
        """Send the code that proves a merchant can read the business email."""
        return EmailService.send_email(
            subject="Your SugboGo business email code",
            recipient=recipient,
            html_template_name="emails/business_email_code.html",
            text_template_name="emails/business_email_code.txt",
            context={"code": code, "expiry_minutes": expiry_minutes},
        )

    @staticmethod
    def send_verification_email(user):
        """
        Send an email verification message to a newly registered user.
        """
        verification_link = (
            EmailVerificationService.generate_verification_link(user)
        )

        context = {
            "user": user,
            "verification_link": verification_link,
        }

        return EmailService.send_email(
            subject="Verify your email",
            recipient=user.USER_EMAIL,
            html_template_name="emails/verify_email.html",
            text_template_name="emails/verify_email.txt",
            context=context,
        )
    

    @staticmethod
    def send_password_reset_email(user, platform: str = Platform.MOBILE,):
        """
        Send a password reset email to a user.
        """
        reset_link = (
            PasswordResetService.generate_reset_link(user, platform=platform)
        )
        
        context = {
            "user": user,
            "reset_link": reset_link,
        }

        return EmailService.send_email(
            subject="Reset your password",
            recipient=user.USER_EMAIL,
            html_template_name="emails/reset_password.html",
            text_template_name="emails/reset_password.txt",
            context=context,
        )

    @staticmethod
    def send_admin_invitation_email(user):
        """Sends the dedicated Web Admin account-setup invitation."""
        invitation_link = (
            AdminInvitationService.generate_invitation_link(user)
        )

        return EmailService.send_email(
            subject="Complete your SugboGo Admin account setup",
            recipient=user.USER_EMAIL,
            html_template_name="emails/admin_invitation.html",
            text_template_name="emails/admin_invitation.txt",
            context={
                "user": user,
                "invitation_link": invitation_link,
                "expiry_hours": (
                    AdminInvitationService.get_invitation_expiry_hours()
                ),
            },
        )
