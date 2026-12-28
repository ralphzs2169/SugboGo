from django.db import transaction
from rest_framework.exceptions import PermissionDenied, ValidationError

from apps.admin_operations.activity_management.models import AdminActivity
from apps.admin_operations.activity_management.services import (
    AdminActivityService,
)
from apps.admin_operations.system_configuration.admin_limit_definitions import (
    MAXIMUM_ADMIN_LIMIT,
    STARTING_ADMIN_LIMIT,
)
from apps.admin_operations.system_configuration.models import (
    AdminLimitConfiguration,
)
from apps.users.models import User


class AdminLimitService:
    """Counts Admin seats and enforces the limit set by a Super Admin."""

    # Invited and suspended Admins keep their seat. Disabled Admins do not.
    SEAT_STATUSES = (
        User.UserStatus.PENDING,
        User.UserStatus.ACTIVE,
        User.UserStatus.SUSPENDED,
    )

    @staticmethod
    def _validate_super_admin_actor(actor: User) -> None:
        """Restricts the Admin limit to active Super Admins."""
        if (
            actor.USER_ROLE != User.UserRole.SUPER_ADMIN
            or not actor.is_active
        ):
            raise PermissionDenied(
                "Only Super Admins can manage the Admin limit.",
            )

    @classmethod
    def count_used_seats(cls) -> int:
        """Counts Admin accounts that hold a seat. Super Admins are not counted."""
        return User.objects.filter(
            USER_ROLE=User.UserRole.ADMIN,
            USER_STATUS__in=cls.SEAT_STATUSES,
        ).count()

    @staticmethod
    def _summarize(*, used: int, limit: int) -> dict:
        """Describes current usage and the limits a Super Admin may choose."""
        return {
            "used": used,
            "limit": limit,
            "minimum": max(1, used),
            "maximum": MAXIMUM_ADMIN_LIMIT,
        }

    @classmethod
    def get_summary(cls, *, actor: User) -> dict:
        """Returns seat usage without creating the configuration row."""
        cls._validate_super_admin_actor(actor)
        limit = (
            AdminLimitConfiguration.objects
            .values_list("ALC_LIMIT", flat=True)
            .first()
        )

        return cls._summarize(
            used=cls.count_used_seats(),
            limit=STARTING_ADMIN_LIMIT if limit is None else limit,
        )

    @staticmethod
    def _lock_configuration() -> AdminLimitConfiguration:
        """Locks the single limit row so that seat checks run one at a time."""
        AdminLimitConfiguration.objects.get_or_create(ALC_ID=1)

        return (
            AdminLimitConfiguration.objects
            .select_for_update()
            .get(ALC_ID=1)
        )

    @classmethod
    def reserve_seat(cls) -> None:
        """Holds the limit lock until commit and rejects an account without a free seat."""
        configuration = cls._lock_configuration()
        used = cls.count_used_seats()
        limit = configuration.ALC_LIMIT

        if used < limit:
            return

        guidance = "Free a seat first."
        if limit < MAXIMUM_ADMIN_LIMIT:
            guidance = "Free a seat or raise the limit first."

        raise ValidationError(
            f"No Admin seats are available: {used} used, limit {limit}. {guidance}",
        )

    @classmethod
    @transaction.atomic
    def set_limit(cls, *, actor: User, limit: int) -> dict:
        """Changes the limit within its allowed range and records the change."""
        cls._validate_super_admin_actor(actor)
        configuration = cls._lock_configuration()
        used = cls.count_used_seats()
        previous_limit = configuration.ALC_LIMIT

        if limit > MAXIMUM_ADMIN_LIMIT:
            raise ValidationError({
                "limit": f"The Admin limit cannot exceed the system maximum of {MAXIMUM_ADMIN_LIMIT}.",
            })
        if limit < max(1, used):
            raise ValidationError({
                "limit": (
                    f"The Admin limit cannot be lower than the {used} seats in use."
                    if used > 1
                    else "The Admin limit must be at least 1."
                ),
            })

        if limit != previous_limit:
            configuration.ALC_LIMIT = limit
            configuration.save(
                update_fields=[
                    "ALC_LIMIT",
                    "ALC_UPDATED_AT",
                ],
            )
            AdminActivityService.record_event(
                actor=actor,
                action=AdminActivity.Action.ADMIN_LIMIT_CHANGED,
                module=AdminActivity.Module.SYSTEM_CONFIGURATION,
                target_type="admin_limit",
                target_id=configuration.pk,
                target_label="Admin limit",
                previous_state={
                    "admin_limit": previous_limit,
                },
                new_state={
                    "admin_limit": limit,
                },
            )

        return cls._summarize(
            used=used,
            limit=limit,
        )
