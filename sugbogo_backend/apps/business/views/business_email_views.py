from core.responses import success_response
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from apps.authentication.permissions import HasRole
from apps.business.models import BusinessEmailVerification
from apps.business.serializers.business_email_serializers import (
    BusinessEmailCodeConfirmSerializer,
    BusinessEmailCodeRequestSerializer,
)
from apps.business.services.business_email_throttles import (
    BusinessEmailCodeThrottle,
    BusinessEmailConfirmThrottle,
)
from apps.business.services.business_email_verification_service import (
    BusinessEmailVerificationService,
)
from apps.users.models import User


class _SendCodeView(APIView):
    """Email a code to the address the merchant typed."""

    purpose = None
    throttle_classes = (BusinessEmailCodeThrottle,)

    def post(self, request):
        """Send a code without ever returning it."""
        serializer = BusinessEmailCodeRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return success_response(
            data=BusinessEmailVerificationService.send_code(
                user=request.user,
                purpose=self.purpose,
                email=serializer.validated_data["email"],
            ),
            message="Code sent.",
        )


class _ConfirmCodeView(APIView):
    """Check the code the merchant received."""

    purpose = None
    throttle_classes = (BusinessEmailConfirmThrottle,)

    def post(self, request):
        """Mark the address verified when its code is correct."""
        serializer = BusinessEmailCodeConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return success_response(
            data=BusinessEmailVerificationService.confirm_code(
                user=request.user,
                purpose=self.purpose,
                email=serializer.validated_data["email"],
                code=serializer.validated_data["code"],
            ),
            message="Business email verified.",
        )


class ApplicationEmailSendCodeView(_SendCodeView):
    """Send a code for the email in a merchant application."""

    permission_classes = (IsAuthenticated,)
    purpose = BusinessEmailVerification.Purpose.APPLICATION


class ApplicationEmailConfirmView(_ConfirmCodeView):
    """Check a code for the email in a merchant application."""

    permission_classes = (IsAuthenticated,)
    purpose = BusinessEmailVerification.Purpose.APPLICATION


class BusinessEmailSendCodeView(_SendCodeView):
    """Send a code for the email of an approved business."""

    permission_classes = (IsAuthenticated, HasRole(User.UserRole.MERCHANT))
    purpose = BusinessEmailVerification.Purpose.BUSINESS


class BusinessEmailConfirmView(_ConfirmCodeView):
    """Check a code and switch the email of an approved business."""

    permission_classes = (IsAuthenticated, HasRole(User.UserRole.MERCHANT))
    purpose = BusinessEmailVerification.Purpose.BUSINESS
