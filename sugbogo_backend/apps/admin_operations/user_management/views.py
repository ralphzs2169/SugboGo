from core.pagination import StandardPagination
from core.responses import error_response, success_response
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from apps.admin_operations.activity_management.serializers import (
    AdminActivitySerializer,
)
from apps.admin_operations.activity_management.services import (
    AdminActivityService,
)
from apps.admin_operations.system_configuration.services.admin_limit_service import (
    AdminLimitService,
)
from apps.admin_operations.user_management.activity_service import (
    UserActivityService,
)
from apps.admin_operations.user_management.serializers import (
    AdminAccessRemovalSerializer,
    AdminCreateSerializer,
    AdminLimitUpdateSerializer,
    AdminUserActivityQuerySerializer,
    AdminUserActivitySerializer,
    AdminUserDetailSerializer,
    AdminUserListQuerySerializer,
    AdminUserListSerializer,
    AdminUserSuspendSerializer,
    AdminUserVerifyEmailSerializer,
)
from apps.admin_operations.user_management.services import (
    UserManagementService,
)
from apps.authentication.permissions import HasRole
from apps.authentication.services.email_service import EmailService
from apps.users.models import User


ADMIN_USER_PERMISSIONS = (
    IsAuthenticated,
    HasRole(
        User.UserRole.ADMIN,
        User.UserRole.SUPER_ADMIN,
    ),
)

SUPER_ADMIN_USER_PERMISSIONS = (
    IsAuthenticated,
    HasRole(User.UserRole.SUPER_ADMIN),
)


def send_admin_invitation(invited_admin):
    """Attempts invitation delivery without undoing the saved account change."""
    try:
        EmailService.send_admin_invitation_email(
            invited_admin,
        )
    except Exception:
        return False

    return True


class AdminCreateView(APIView):
    """Handles Super Admin creation of invited Admin accounts."""

    permission_classes = SUPER_ADMIN_USER_PERMISSIONS

    def post(self, request):
        """Creates a pending Admin and attempts invitation delivery."""
        serializer = AdminCreateSerializer(
            data=request.data,
        )
        serializer.is_valid(
            raise_exception=True,
        )

        invited_admin = UserManagementService.create_admin(
            actor=request.user,
            **serializer.validated_data,
        )

        invitation_email_sent = send_admin_invitation(invited_admin)

        message = "Admin account created and invitation sent successfully."

        if not invitation_email_sent:
            message = (
                "Admin account created, but the invitation email could not "
                "be sent. Please resend the invitation."
            )

        return success_response(
            data={
                "id": invited_admin.USER_ID,
                "email": invited_admin.USER_EMAIL,
                "first_name": invited_admin.USER_FNAME,
                "last_name": invited_admin.USER_LNAME,
                "role": invited_admin.USER_ROLE,
                "status": invited_admin.USER_STATUS,
                "email_verified": invited_admin.EMAIL_VERIFIED,
                "invitation_email_sent": invitation_email_sent,
            },
            message=message,
            status_code=status.HTTP_201_CREATED,
        )


class AdminLimitView(APIView):
    """Handles Super Admin viewing and changing of the Admin limit."""

    permission_classes = SUPER_ADMIN_USER_PERMISSIONS

    def get(self, request):
        """Returns seats in use, the current limit, and the allowed range."""
        return success_response(
            data=AdminLimitService.get_summary(
                actor=request.user,
            ),
            message="Admin limit retrieved successfully.",
        )

    def patch(self, request):
        """Changes the current limit within the allowed range."""
        serializer = AdminLimitUpdateSerializer(
            data=request.data,
        )
        serializer.is_valid(
            raise_exception=True,
        )

        return success_response(
            data=AdminLimitService.set_limit(
                actor=request.user,
                limit=serializer.validated_data["limit"],
            ),
            message="Admin limit updated successfully.",
        )


class AdminInvitationResendView(APIView):
    """Handles Super Admin resending of incomplete Admin invitations."""

    permission_classes = SUPER_ADMIN_USER_PERMISSIONS

    def post(self, request, user_id):
        """Sends a new invitation for an eligible pending Admin."""
        invited_admin = UserManagementService.get_invited_admin(
            actor=request.user,
            user_id=user_id,
        )

        try:
            EmailService.send_admin_invitation_email(
                invited_admin,
            )
        except Exception:
            return error_response(
                message="The Admin invitation email could not be sent.",
                code="INVITATION_DELIVERY_FAILED",
                status_code=status.HTTP_502_BAD_GATEWAY,
            )

        return success_response(
            data={
                "id": invited_admin.USER_ID,
                "email": invited_admin.USER_EMAIL,
            },
            message="Admin invitation sent successfully.",
        )


class AdminInvitationCancelView(APIView):
    """Handles Super Admin cancellation of a pending Admin invitation."""

    permission_classes = SUPER_ADMIN_USER_PERMISSIONS

    def post(self, request, user_id):
        """Disables the pending Admin so the invitation link stops working."""
        user = UserManagementService.cancel_admin_invitation(
            actor=request.user,
            user_id=user_id,
        )

        return success_response(
            data={
                "id": user.USER_ID,
                "status": user.USER_STATUS,
            },
            message="Admin invitation cancelled successfully.",
        )


class AdminAccessRemovalView(APIView):
    """Handles Super Admin removal of a departing Admin's access."""

    permission_classes = SUPER_ADMIN_USER_PERMISSIONS

    def post(self, request, user_id):
        """Disables the Admin and records the validated reason."""
        serializer = AdminAccessRemovalSerializer(
            data=request.data,
        )
        serializer.is_valid(
            raise_exception=True,
        )

        user = UserManagementService.remove_admin_access(
            actor=request.user,
            user_id=user_id,
            **serializer.validated_data,
        )

        return success_response(
            data={
                "id": user.USER_ID,
                "status": user.USER_STATUS,
            },
            message="Admin access removed successfully.",
        )


class AdminUserListView(APIView):
    """Handles administrator user listing and filtering."""

    permission_classes = ADMIN_USER_PERMISSIONS

    def get(self, request):
        """Returns a paginated list of users."""
        query_serializer = AdminUserListQuerySerializer(
            data=request.query_params,
        )
        query_serializer.is_valid(
            raise_exception=True,
        )

        users = UserManagementService.list_users(
            **query_serializer.validated_data,
        )

        paginator = StandardPagination()
        page = paginator.paginate_queryset(
            users,
            request,
        )

        serializer = AdminUserListSerializer(
            page,
            many=True,
        )

        return paginator.get_paginated_response(
            serializer.data,
        )


class AdminUserDetailView(APIView):
    """Handles administrator viewing of a user profile."""

    permission_classes = ADMIN_USER_PERMISSIONS

    def get(self, request, user_id):
        """Returns one administrator-facing user profile."""
        user = UserManagementService.get_user_detail(
            user_id,
        )
        data = AdminUserDetailSerializer(user).data
        snapshot = UserManagementService.manual_verification_snapshot(
            request.user,
            user,
        )
        if snapshot is not None:
            data["verification_snapshot"] = snapshot

        return success_response(
            data=data,
            message="User retrieved successfully.",
        )


class AdminUserVerifyEmailView(APIView):
    """Accept a Super Admin's attestation for an eligible user's current email."""

    permission_classes = SUPER_ADMIN_USER_PERMISSIONS

    def post(
        self,
        request,
        user_id,
    ):
        """Record and return the verification state for the reviewed account."""
        serializer = AdminUserVerifyEmailSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        user = UserManagementService.verify_user_email(
            actor=request.user,
            user_id=user_id,
            **serializer.validated_data,
        )
        return success_response(
            data={
                "id": user.pk,
                "email_verified": user.EMAIL_VERIFIED,
                "email_verified_at": user.EMAIL_VERIFIED_AT,
            },
            message="Email verified successfully.",
        )


class AdminUserSuspendView(APIView):
    """Handles administrator suspension of eligible users."""

    permission_classes = ADMIN_USER_PERMISSIONS

    def post(self, request, user_id):
        """Suspends an active user for the validated reason."""
        serializer = AdminUserSuspendSerializer(
            data=request.data,
        )
        serializer.is_valid(
            raise_exception=True,
        )

        user = UserManagementService.suspend_user(
            actor=request.user,
            user_id=user_id,
            reason=serializer.validated_data["reason"],
        )

        return success_response(
            data={
                "id": user.USER_ID,
                "status": user.USER_STATUS,
            },
            message="User suspended successfully.",
        )


class AdminUserReactivateView(APIView):
    """Handles administrator reactivation of eligible users."""

    permission_classes = ADMIN_USER_PERMISSIONS

    def post(self, request, user_id):
        """Reactivates a user, or invites a disabled Admin to set up access again."""
        user = UserManagementService.reactivate_user(
            actor=request.user,
            user_id=user_id,
        )

        data = {
            "id": user.USER_ID,
            "status": user.USER_STATUS,
        }
        message = "User reactivated successfully."

        if user.USER_STATUS == User.UserStatus.PENDING:
            data["invitation_email_sent"] = send_admin_invitation(user)
            message = "Admin restored and invitation sent successfully."
            if not data["invitation_email_sent"]:
                message = (
                    "Admin restored, but the invitation email could not be "
                    "sent. Please resend the invitation."
                )

        return success_response(
            data=data,
            message=message,
        )


class AdminUserActivityView(APIView):
    """Handles administrator viewing of recent user-generated activity."""

    permission_classes = ADMIN_USER_PERMISSIONS

    def get(self, request, user_id):
        """Returns a limited newest-first user activity feed."""
        query_serializer = AdminUserActivityQuerySerializer(
            data=request.query_params,
        )
        query_serializer.is_valid(
            raise_exception=True,
        )

        user = UserManagementService.get_user(
            user_id,
        )
        activities = UserActivityService.list_recent_activity(
            user=user,
            limit=query_serializer.validated_data["limit"],
        )

        return success_response(
            data=AdminUserActivitySerializer(
                activities,
                many=True,
            ).data,
            message="User activity retrieved successfully.",
        )


class AdminUserAdministrativeHistoryView(APIView):
    """Handles administrator viewing of actions performed on a user."""

    permission_classes = ADMIN_USER_PERMISSIONS

    def get(self, request, user_id):
        """Returns paginated newest-first administrative history."""
        user = UserManagementService.get_user(
            user_id,
        )
        history = AdminActivityService.list_for_user(
            user,
        )

        paginator = StandardPagination()
        page = paginator.paginate_queryset(
            history,
            request,
        )

        serializer = AdminActivitySerializer(
            page,
            many=True,
            context={"viewer": request.user},
        )

        return paginator.get_paginated_response(
            serializer.data,
        )
