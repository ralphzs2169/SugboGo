import json

from django.db import IntegrityError, transaction
from django.db.models import Count, Prefetch, Q, Value
from django.db.models.functions import Concat
from django.utils.crypto import constant_time_compare, salted_hmac
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError

from apps.admin_operations.activity_management.models import AdminActivity
from apps.admin_operations.activity_management.services import (
    AdminActivityService,
)
from apps.admin_operations.system_configuration.services.admin_limit_service import (
    AdminLimitService,
)
from apps.authentication.services.session_service import SessionService
from apps.authentication.services.verification_service import EmailVerificationService
from apps.merchant_application.models import MerchantApplication
from apps.users.models import User


class UserManagementService:
    """Handles administrator-facing user queries and account transitions."""

    @staticmethod
    def _validate_super_admin_actor(actor: User) -> None:
        """Restricts Admin provisioning operations to Super Admins."""
        if actor.USER_ROLE != User.UserRole.SUPER_ADMIN:
            raise PermissionDenied(
                "Only Super Admins can manage Admin invitations.",
            )

    @staticmethod
    @transaction.atomic
    def create_admin(
        *,
        actor: User,
        email: str,
        first_name: str,
        last_name: str,
    ) -> User:
        """Creates and audits one pending Admin account when a seat is free."""
        UserManagementService._validate_super_admin_actor(actor)
        # Canonicalizing the complete address lets the database's existing
        # unique constraint close same-email races without a new CI index.
        normalized_email = User.objects.normalize_email(email).casefold()

        if User.objects.filter(
            USER_EMAIL__iexact=normalized_email,
        ).exists():
            raise ValidationError(
                {
                    "email": "An account with this email already exists.",
                },
            )

        AdminLimitService.reserve_seat()

        try:
            invited_admin = User.objects.create_user(
                email=normalized_email,
                password=None,
                USER_FNAME=first_name,
                USER_LNAME=last_name,
                USER_ROLE=User.UserRole.ADMIN,
                USER_STATUS=User.UserStatus.PENDING,
                EMAIL_VERIFIED=False,
                EMAIL_VERIFIED_AT=None,
                is_staff=False,
                is_superuser=False,
            )
        except IntegrityError as exc:
            raise ValidationError(
                {
                    "email": "An account with this email already exists.",
                },
            ) from exc

        AdminActivityService.record_user_action(
            actor=actor,
            target_user=invited_admin,
            action=AdminActivity.Action.ADMIN_CREATED,
        )

        return invited_admin

    @staticmethod
    def is_invitation_resend_eligible(user: User) -> bool:
        """Checks account eligibility independently of the actor's permissions."""
        return (
            user.USER_ROLE == User.UserRole.ADMIN
            and user.USER_STATUS == User.UserStatus.PENDING
            and not user.EMAIL_VERIFIED
            and not user.has_usable_password()
        )

    @staticmethod
    def get_invited_admin(
        *,
        actor: User,
        user_id: int,
    ) -> User:
        """Returns an Admin account that remains eligible for invitation resend."""
        UserManagementService._validate_super_admin_actor(actor)
        invited_admin = UserManagementService.get_user(user_id)

        if not UserManagementService.is_invitation_resend_eligible(
            invited_admin,
        ):
            raise ValidationError(
                "Invitation can only be resent to an incomplete pending Admin.",
            )

        return invited_admin

    @staticmethod
    def list_users(
        *,
        search=None,
        role=None,
        status=None,
        ordering=None,
    ):
        """Returns the filtered and ordered administrator user list."""
        queryset = User.objects.all()

        if search:
            queryset = queryset.annotate(
                admin_full_name=Concat(
                    "USER_FNAME",
                    Value(" "),
                    "USER_LNAME",
                ),
            ).filter(
                Q(USER_EMAIL__icontains=search)
                | Q(USER_FNAME__icontains=search)
                | Q(USER_LNAME__icontains=search)
                | Q(admin_full_name__icontains=search)
            )

        if role:
            queryset = queryset.filter(
                USER_ROLE=role,
            )

        if status:
            queryset = queryset.filter(
                USER_STATUS=status,
            )

        ordering_map = {
            "name": ("USER_FNAME", "USER_LNAME"),
            "-name": ("-USER_FNAME", "-USER_LNAME"),
            "email": ("USER_EMAIL",),
            "-email": ("-USER_EMAIL",),
            "role": ("USER_ROLE",),
            "-role": ("-USER_ROLE",),
            "status": ("USER_STATUS",),
            "-status": ("-USER_STATUS",),
            "joined_at": ("USER_CREATED_AT",),
            "-joined_at": ("-USER_CREATED_AT",),
        }

        return queryset.order_by(
            *ordering_map.get(
                ordering,
                ("-USER_CREATED_AT",),
            ),
            "USER_ID",
        )

    @staticmethod
    def get_user(user_id: int) -> User:
        """Retrieves one user for administrator operations."""
        try:
            return User.objects.get(
                USER_ID=user_id,
            )
        except User.DoesNotExist:
            raise NotFound(
                "The requested user could not be found.",
            ) from None

    @staticmethod
    def get_user_detail(user_id: int) -> User:
        """Retrieves one user with profile relationships and activity counts."""
        applications = (
            MerchantApplication.objects
            .select_related(
                "BUSN_ID",
            )
            .order_by(
                "-MAPP_CREATED_AT",
            )
        )

        try:
            return (
                User.objects
                .select_related(
                    "owned_business",
                )
                .prefetch_related(
                    Prefetch(
                        "merchant_applications",
                        queryset=applications,
                        to_attr="admin_merchant_applications",
                    ),
                )
                .annotate(
                    admin_review_count=Count(
                        "reviews",
                        distinct=True,
                    ),
                    admin_vouch_count=Count(
                        "business_vouches",
                        filter=Q(
                            business_vouches__VOUCH_WITHDRAWN_AT__isnull=True,
                        ),
                        distinct=True,
                    ),
                    admin_report_count=Count(
                        "review_reports",
                        distinct=True,
                    ),
                    admin_review_dispute_count=Count(
                        "merchant_review_disputes",
                        distinct=True,
                    ),
                )
                .get(
                    USER_ID=user_id,
                )
            )
        except User.DoesNotExist:
            raise NotFound(
                "The requested user could not be found.",
            ) from None

    @staticmethod
    def _validate_actor_can_manage_user(
        *,
        actor: User,
        target_user: User,
    ) -> None:
        """Enforces the administrator-to-target role authority matrix."""
        if actor.USER_ID == target_user.USER_ID:
            raise PermissionDenied(
                "Administrators cannot change their own account status.",
            )

        allowed_target_roles = {
            User.UserRole.EXPLORER,
            User.UserRole.MERCHANT,
        }

        if actor.USER_ROLE == User.UserRole.SUPER_ADMIN:
            allowed_target_roles.add(
                User.UserRole.ADMIN,
            )

        if target_user.USER_ROLE not in allowed_target_roles:
            raise PermissionDenied(
                "You do not have permission to change this user's account status.",
            )

    @staticmethod
    def _get_locked_user(user_id: int) -> User:
        """Locks and retrieves a target user for an account transition."""
        try:
            return (
                User.objects
                .select_for_update()
                .get(
                    USER_ID=user_id,
                )
            )
        except User.DoesNotExist:
            raise NotFound(
                "The requested user could not be found.",
            ) from None

    @staticmethod
    def _is_manual_verification_target(user: User) -> bool:
        """Limit manual verification to active consumer accounts."""
        return (
            user.is_active
            and user.USER_ROLE in (
                User.UserRole.EXPLORER,
                User.UserRole.MERCHANT,
            )
        )

    @staticmethod
    def _manual_verification_snapshot(
        actor: User,
        target: User,
    ) -> str:
        """Bind a review to the actor and current address and password without exposing the hash."""
        state = json.dumps(
            [
                actor.pk,
                target.pk,
                target.USER_EMAIL,
                target.password,
                target.USER_ROLE,
                target.USER_STATUS,
            ],
        )
        return salted_hmac(
            "admin-user-manual-email-verification",
            state,
            algorithm="sha256",
        ).hexdigest()

    @staticmethod
    def manual_verification_snapshot(
        actor: User,
        target: User,
    ) -> str | None:
        """Expose a review snapshot only to the administrator who can perform the action."""
        if (
            actor.USER_ROLE != User.UserRole.SUPER_ADMIN
            or not actor.is_active
            or target.EMAIL_VERIFIED
            or not UserManagementService._is_manual_verification_target(target)
        ):
            return None

        return UserManagementService._manual_verification_snapshot(
            actor,
            target,
        )

    @staticmethod
    @transaction.atomic
    def verify_user_email(
        *,
        actor: User,
        user_id: int,
        reason: str,
        ownership_confirmed: bool,
        verification_snapshot: str,
    ) -> User:
        """Apply an attested verification and record its decision in the same transaction."""
        if (
            actor.USER_ROLE != User.UserRole.SUPER_ADMIN
            or not actor.is_active
        ):
            raise PermissionDenied(
                "Only active Super Admins can verify email manually.",
            )

        if ownership_confirmed is not True:
            raise ValidationError({
                "ownership_confirmed": "Confirm email ownership and account control.",
            })

        target = UserManagementService._get_locked_user(user_id)
        if not UserManagementService._is_manual_verification_target(target):
            raise ValidationError(
                "Only active Explorer and Merchant accounts can be verified manually.",
            )

        current_snapshot = UserManagementService._manual_verification_snapshot(
            actor,
            target,
        )
        if not constant_time_compare(verification_snapshot, current_snapshot):
            raise ValidationError(
                "The account details changed. Refresh User Details and review them again.",
            )

        if target.EMAIL_VERIFIED:
            return target

        EmailVerificationService.apply_verification(target)
        AdminActivityService.record_user_action(
            actor=actor,
            target_user=target,
            action=AdminActivity.Action.USER_EMAIL_MANUALLY_VERIFIED,
            context={
                "reason": reason,
                "ownership_confirmed": ownership_confirmed,
            },
        )
        return target

    @staticmethod
    @transaction.atomic
    def suspend_user(
        *,
        actor: User,
        user_id: int,
        reason: str,
    ) -> User:
        """Suspends an eligible active user and revokes refresh sessions."""
        target_user = UserManagementService._get_locked_user(
            user_id,
        )

        UserManagementService._validate_actor_can_manage_user(
            actor=actor,
            target_user=target_user,
        )

        if target_user.USER_STATUS != User.UserStatus.ACTIVE:
            raise ValidationError(
                "Only active users can be suspended.",
            )

        target_user.USER_STATUS = User.UserStatus.SUSPENDED
        target_user.save(
            update_fields=[
                "USER_STATUS",
                "USER_UPDATED_AT",
            ],
        )

        SessionService.revoke_all_sessions(
            target_user,
        )

        AdminActivityService.record_user_action(
            actor=actor,
            target_user=target_user,
            action=AdminActivity.Action.USER_SUSPENDED,
            context={
                "reason": reason,
            },
        )

        return target_user

    @staticmethod
    @transaction.atomic
    def reactivate_user(
        *,
        actor: User,
        user_id: int,
    ) -> User:
        """Reactivates an eligible suspended or disabled user after manual review."""
        target_user = UserManagementService._get_locked_user(
            user_id,
        )

        UserManagementService._validate_actor_can_manage_user(
            actor=actor,
            target_user=target_user,
        )

        if target_user.USER_STATUS not in (
            User.UserStatus.SUSPENDED,
            User.UserStatus.DISABLED,
        ):
            raise ValidationError(
                "Only suspended or disabled users can be reactivated.",
            )

        target_user.USER_STATUS = User.UserStatus.ACTIVE
        target_user.save(
            update_fields=[
                "USER_STATUS",
                "USER_UPDATED_AT",
            ],
        )

        AdminActivityService.record_user_action(
            actor=actor,
            target_user=target_user,
            action=AdminActivity.Action.USER_REACTIVATED,
        )

        return target_user
