from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch

from django.db import IntegrityError, connections, transaction
from django.test import skipUnlessDBFeature
from django.urls import reverse
from rest_framework.test import APIClient, APITestCase, APITransactionTestCase

from apps.admin_operations.activity_management.models import AdminActivity
from apps.admin_operations.dashboard.recent_decisions_service import (
    RecentDecisionsService,
)
from apps.admin_operations.system_configuration.admin_limit_definitions import (
    MAXIMUM_ADMIN_LIMIT,
    STARTING_ADMIN_LIMIT,
)
from apps.admin_operations.system_configuration.models import (
    AdminLimitConfiguration,
)
from apps.users.models import User

SEND_INVITATION = (
    "apps.admin_operations.user_management.views."
    "EmailService.send_admin_invitation_email"
)


class AdminLimitSetup:
    """Provide a Super Admin and direct account creation that bypasses the limit."""

    def setUp(self):
        super().setUp()
        self.super_admin = self.make_user(
            "super-admin@example.com",
            User.UserRole.SUPER_ADMIN,
        )
        self.client.force_authenticate(self.super_admin)
        self.limit_url = reverse("admin-limit")
        self.create_url = reverse("admin-create")

    def make_user(
        self,
        email,
        role=User.UserRole.ADMIN,
        status=User.UserStatus.ACTIVE,
    ):
        """Create an account directly, as existing records would already be stored."""
        return User.objects.create_user(
            email=email,
            password="Initial-password-15!",
            USER_FNAME="Test",
            USER_LNAME="User",
            USER_ROLE=role,
            USER_STATUS=status,
            EMAIL_VERIFIED=True,
        )

    def make_admins(self, count):
        """Create several active Admins."""
        return [
            self.make_user(f"seat-{index}@example.com")
            for index in range(count)
        ]

    def invite(self, email="new-admin@example.com", client=None):
        """Submit Add Admin with delivery replaced by the caller's mock."""
        return (client or self.client).post(
            self.create_url,
            {
                "email": email,
                "first_name": "New",
                "last_name": "Admin",
            },
            format="json",
        )

    def set_limit(self, limit):
        """Submit a new limit."""
        return self.client.patch(
            self.limit_url,
            {"limit": limit},
            format="json",
        )

    def limit_events(self):
        """Return recorded limit changes."""
        return AdminActivity.objects.filter(
            AACT_ACTION=AdminActivity.Action.ADMIN_LIMIT_CHANGED,
        )


@patch(SEND_INVITATION)
class AdminLimitTests(AdminLimitSetup, APITestCase):
    """Verify seat counting, limit boundaries, permissions, and the audit record."""

    def test_policy_starts_at_three_with_a_maximum_of_five(self, _send):
        self.assertEqual((STARTING_ADMIN_LIMIT, MAXIMUM_ADMIN_LIMIT), (3, 5))
        response = self.client.get(self.limit_url)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.data["data"],
            {"used": 0, "limit": 3, "minimum": 1, "maximum": 5},
        )
        self.assertFalse(AdminLimitConfiguration.objects.exists())

    def test_only_super_admins_can_view_or_change_the_limit(self, _send):
        actors = [
            self.make_user(f"{role}@example.com", role)
            for role in (
                User.UserRole.ADMIN,
                User.UserRole.EXPLORER,
                User.UserRole.MERCHANT,
            )
        ]
        for actor in actors:
            with self.subTest(role=actor.USER_ROLE):
                self.client.force_authenticate(actor)
                self.assertEqual(self.client.get(self.limit_url).status_code, 403)
                self.assertEqual(self.set_limit(4).status_code, 403)

        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(self.limit_url).status_code, 401)
        self.assertEqual(self.set_limit(4).status_code, 401)
        self.assertFalse(self.limit_events().exists())

    def test_pending_active_and_suspended_admins_hold_seats(self, _send):
        for role, status in (
            (User.UserRole.ADMIN, User.UserStatus.PENDING),
            (User.UserRole.ADMIN, User.UserStatus.ACTIVE),
            (User.UserRole.ADMIN, User.UserStatus.SUSPENDED),
            (User.UserRole.ADMIN, User.UserStatus.DISABLED),
            (User.UserRole.SUPER_ADMIN, User.UserStatus.ACTIVE),
            (User.UserRole.EXPLORER, User.UserStatus.ACTIVE),
            (User.UserRole.MERCHANT, User.UserStatus.ACTIVE),
        ):
            self.make_user(f"{role}-{status}@example.com", role, status)

        self.assertEqual(self.client.get(self.limit_url).data["data"]["used"], 3)

    def test_invitation_uses_the_last_seat_and_the_next_is_refused(self, send):
        self.make_admins(2)
        self.assertEqual(self.invite("third@example.com").status_code, 201)

        response = self.invite("fourth@example.com")

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.data["message"],
            "No Admin seats are available: 3 used, limit 3. "
            "Free a seat or raise the limit first.",
        )
        self.assertFalse(User.objects.filter(USER_EMAIL="fourth@example.com").exists())
        self.assertEqual(send.call_count, 1)

    def test_raising_the_limit_allows_another_admin(self, _send):
        self.make_admins(3)
        self.assertEqual(self.invite().status_code, 400)

        response = self.set_limit(4)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.data["data"],
            {"used": 3, "limit": 4, "minimum": 3, "maximum": 5},
        )
        self.assertEqual(self.invite().status_code, 201)

    def test_full_at_the_maximum_does_not_suggest_raising_the_limit(self, _send):
        self.make_admins(5)
        self.assertEqual(self.set_limit(5).status_code, 200)

        self.assertEqual(
            self.invite().data["message"],
            "No Admin seats are available: 5 used, limit 5. Free a seat first.",
        )

    def test_limit_boundaries(self, _send):
        self.make_admins(2)
        for limit, expected in (
            (6, 400),
            (5, 200),
            (2, 200),
            (1, 400),
            (0, 400),
            (-1, 400),
            ("many", 400),
            (None, 400),
        ):
            with self.subTest(limit=limit):
                self.assertEqual(self.set_limit(limit).status_code, expected)

        self.assertEqual(AdminLimitConfiguration.objects.get().ALC_LIMIT, 2)
        self.assertIn("system maximum of 5", self.set_limit(6).data["message"])
        self.assertIn("2 seats in use", self.set_limit(1).data["message"])

    def test_limit_can_be_one_when_no_seats_are_used(self, _send):
        self.assertEqual(self.set_limit(0).status_code, 400)
        self.assertEqual(self.set_limit(1).status_code, 200)

    def test_database_rejects_values_outside_the_policy(self, _send):
        for values in ({"ALC_LIMIT": 6}, {"ALC_LIMIT": 0}, {"ALC_ID": 2}):
            with (
                self.subTest(values=values),
                self.assertRaises(IntegrityError),
                transaction.atomic(),
            ):
                AdminLimitConfiguration.objects.create(**values)

    def test_existing_admins_above_the_limit_are_kept_and_new_ones_blocked(self, _send):
        admins = self.make_admins(4)

        self.assertEqual(self.invite().status_code, 400)
        self.assertEqual(self.set_limit(3).status_code, 400)
        for admin in admins:
            admin.refresh_from_db()
            self.assertEqual(admin.USER_STATUS, User.UserStatus.ACTIVE)

        self.assertEqual(self.set_limit(5).status_code, 200)
        self.assertEqual(self.invite().status_code, 201)

    def test_change_is_recorded_with_old_value_new_value_and_actor(self, _send):
        self.set_limit(4)
        self.set_limit(4)

        event = self.limit_events().get()
        self.assertEqual(event.ACTOR_ID, self.super_admin)
        self.assertEqual(event.AACT_PREVIOUS_STATE, {"admin_limit": 3})
        self.assertEqual(event.AACT_NEW_STATE, {"admin_limit": 4})

        detail = self.client.get(
            reverse(
                "unified-activity-detail",
                args=[f"admin_activity:{event.pk}:admin_limit_changed"],
            ),
        ).data["data"]
        self.assertEqual(detail["module"], "system_configuration")
        self.assertEqual(detail["target_label"], "Admin limit")
        self.assertEqual(detail["previous_state"], {"admin_limit": 3})
        self.assertEqual(detail["new_state"], {"admin_limit": 4})

        decision = RecentDecisionsService.get_recent_decisions()["items"][0]
        self.assertEqual(decision["action_label"], "Admin limit changed")
        self.assertEqual(
            decision["entity"],
            {"type": "admin_limit", "id": None, "label": "Admin seats"},
        )


class AdminLimitConcurrencyTests(AdminLimitSetup, APITransactionTestCase):
    """Exercise simultaneous invitations on separate database connections."""

    @skipUnlessDBFeature("has_select_for_update")
    def test_two_invitations_cannot_share_the_last_seat(self):
        self.make_admins(2)
        start = Barrier(2)

        def invite(email):
            """Submit one invitation through a separate connection."""
            client = APIClient()
            client.force_authenticate(self.super_admin)
            try:
                start.wait(timeout=10)
                return self.invite(email, client).status_code
            finally:
                connections["default"].close()

        with (
            patch(SEND_INVITATION),
            ThreadPoolExecutor(max_workers=2) as executor,
        ):
            requests = [
                executor.submit(invite, f"race-{index}@example.com")
                for index in range(2)
            ]
            results = [
                request.result(timeout=20)
                for request in requests
            ]

        self.assertCountEqual(results, [201, 400])
        self.assertEqual(
            User.objects.filter(USER_ROLE=User.UserRole.ADMIN).count(),
            3,
        )
