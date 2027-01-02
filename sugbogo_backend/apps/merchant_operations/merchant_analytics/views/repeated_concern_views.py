"""Serve saved Repeated concerns to a Merchant Plus owner."""

from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from apps.authentication.permissions import HasRole
from apps.merchant_operations.business_profile.services.business_profile_service import BusinessProfileService
from apps.users.models import User
from core.responses import success_response

from ..permissions import HasMerchantPlus
from ..serializers.repeated_concern_serializers import (
    RepeatedConcernQuerySerializer,
    RepeatedConcernReportSerializer,
)
from ..services.repeated_concern_report_service import RepeatedConcernReportService


class RepeatedConcernView(APIView):
    """Check login, merchant role, and Plus, then read only the caller's own business."""

    permission_classes = (IsAuthenticated, HasRole(User.UserRole.MERCHANT), HasMerchantPlus)

    def get(self, request):
        """Return the saved report. This never calls Gemini or starts an update."""
        query = RepeatedConcernQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        business = BusinessProfileService.get_business_for_merchant(request.user)
        report = RepeatedConcernReportService.get_report(business.pk)
        return success_response(
            data=RepeatedConcernReportSerializer(report).data,
            message="Repeated concerns retrieved successfully.",
        )
