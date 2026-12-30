from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

from django.urls import reverse
from rest_framework.test import APIClient, APITestCase
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken
from rest_framework_simplejwt.tokens import RefreshToken

from apps.admin_operations.activity_management.models import AdminActivity
from apps.admin_operations.dashboard.recent_decisions_service import (
    RecentDecisionsService,
)
from apps.admin_operations.user_management.test_admin_limit import (
    SEND_INVITATION,
    AdminLimitSetup,
)
from apps.authentication.models import OAuthAccount
from apps.authentication.services.admin_invitation_service import (
    AdminInvitationService,
)
from apps.users.models import User

PASSWORD = "Initial-password-15!"
NEW_PASSWORD = "Another-Strong-Setup-482!"


class AdminLeavingSetup(AdminLimitSetup):
    """Provide one active Admin, one invited Admin, and request helpers."""

    def setUp(self):
        super().setUp()
        self.admin = self.make_user("leaving@example.com")
        self.invited = User.objects.create_user(
            email="invited@example.com",
            password=None,
            USER_FNAME="Invited",
            USER_LNAME="Admin",
            USER_ROLE=User.UserRole.ADMIN,
            USER_STATUS=User.UserStatus.PENDING,
        )

    def submit(self, name, target, payload=None):
        """Post one account action."""
        return self.client.post(
            reverse(name, args=[target.pk]),
            payload or {},
            format="json",
        )

    def remove(self, target, **payload):
        """Remove access with a default reason."""
        return self.submit(
            "admin-access-remove",
            target,
            {"reason": "resigned", **payload},
        )

    def cancel(self, target):
        """Cancel an invitation."""
        return self.submit("admin-invitation-cancel", target)

    def restore(self, target):
        """Restore a disabled Admin."""
        return self.submit("admin-user-reactivate", target)

    def used_seats(self):
        """Read seat usage from the API."""
        return self.client.get(self.limit_url).data["data"]["used"]

    def login(self, email, password=PASSWORD):
        """Sign in through the public Admin login."""
        return APIClient().post(
            reverse("admin_login"),
            {"email": email, "password": password},
            format="json",
        )

    def complete_setup(self, link, password=NEW_PASSWORD):
        """Finish account setup with an emailed link."""
        query = parse_qs(urlparse(link).query)
        return APIClient().post(
            reverse("complete_admin_invitation"),
            {
                "uid": query["uid"][0],
                "token": query["token"][0],
                "password": password,
                "confirm_password": password,
            },
            format="json",
        )

    def event(self, action, target):
        """Return the single recorded action for an account."""
        return AdminActivity.objects.get(
            AACT_ACTION=action,
            TARGET_USER_ID=target,
        )


@patch(SEND_INVITATION)
class RemoveAdminAccessTests(AdminLeavingSetup, APITestCase):
    """Verify what happens to an Admin account when the person leaves."""

    def test_removal_closes_every_way_in_and_keeps_the_account(self, _send):
        self.assertEqual(self.login(self.admin.USER_EMAIL).status_code, 200)
        refresh = RefreshToken.for_user(self.admin)
        access = str(refresh.access_token)
        OAuthAccount.objects.create(
            USER=self.admin,
            OAUTH_PROVIDER=OAuthAccount.OAuthProvider.GOOGLE,
            OAUTH_PROVIDER_ID="leaving-subject",
        )
        self.assertEqual(self.used_seats(), 2)

        response = self.remove(self.admin, note="Last day was Friday.")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.data["data"],
            {"id": self.admin.pk, "status": "disabled"},
        )
        self.admin.refresh_from_db()
        self.assertEqual(self.admin.USER_STATUS, User.UserStatus.DISABLED)
        self.assertEqual(self.admin.USER_ROLE, User.UserRole.ADMIN)
        self.assertFalse(self.admin.has_usable_password())
        self.assertFalse(self.admin.OAUTH_ACCOUNTS.exists())
        self.assertTrue(
            BlacklistedToken.objects.filter(token__jti=refresh["jti"]).exists(),
        )
        self.assertEqual(self.login(self.admin.USER_EMAIL).status_code, 401)
        old_session = APIClient()
        old_session.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
        self.assertEqual(old_session.get(reverse("admin-user-list")).status_code, 401)
        self.assertEqual(self.used_seats(), 1)

    def test_reason_note_and_status_are_recorded(self, _send):
        self.remove(self.admin, reason="contract_ended", note="Term finished.")

        event = self.event(AdminActivity.Action.ADMIN_ACCESS_REMOVED, self.admin)
        self.assertEqual(event.ACTOR_ID, self.super_admin)
        self.assertEqual(event.AACT_REASON, "Contract ended: Term finished.")
        detail = self.client.get(
            reverse(
                "unified-activity-detail",
                args=[f"admin_activity:{event.pk}:admin_access_removed"],
            ),
        ).data["data"]
        self.assertEqual(detail["module"], "user")
        self.assertEqual(detail["target_label"], self.admin.full_name)
        self.assertEqual(detail["reason"], "Contract ended: Term finished.")
        self.assertEqual(detail["previous_state"], {"status": "active"})
        self.assertEqual(detail["new_state"], {"status": "disabled"})
        history = self.client.get(
            reverse("admin-user-administrative-history", args=[self.admin.pk]),
        ).data["data"]["items"][0]
        self.assertEqual(history["action"], "admin_access_removed")
        self.assertEqual(
            history["context"],
            {"reason": "Contract ended: Term finished."},
        )
        decision = RecentDecisionsService.get_recent_decisions()["items"][0]
        self.assertEqual(decision["action_label"], "Admin access removed")
        self.assertEqual(decision["entity"]["label"], self.admin.full_name)

    def test_only_super_admins_can_read_why_access_was_removed(self, _send):
        self.remove(self.admin, reason="contract_ended", note="Term finished.")
        event = self.event(AdminActivity.Action.ADMIN_ACCESS_REMOVED, self.admin)
        self.client.force_authenticate(self.make_user("colleague@example.com"))

        detail = self.client.get(
            reverse(
                "unified-activity-detail",
                args=[f"admin_activity:{event.pk}:admin_access_removed"],
            ),
        )
        history = self.client.get(
            reverse("admin-user-administrative-history", args=[self.admin.pk]),
        )

        self.assertEqual(detail.status_code, 200)
        self.assertIsNone(detail.data["data"]["reason"])
        self.assertEqual(detail.data["data"]["new_state"], {"status": "disabled"})
        self.assertEqual(history.status_code, 200)
        entry = history.data["data"]["items"][0]
        self.assertEqual(entry["action"], "admin_access_removed")
        self.assertEqual(entry["context"], {})
        for response in (detail, history):
            self.assertNotIn("Contract ended", repr(response.data))
            self.assertNotIn("Term finished", repr(response.data))

    def test_reason_is_required_and_other_needs_a_note(self, _send):
        for payload in (
            {"reason": None},
            {"reason": "retired"},
            {"reason": "other"},
            {"reason": "other", "note": "   "},
            {"reason": "resigned", "note": "x" * 1001},
        ):
            with self.subTest(payload=str(payload)[:40]):
                self.assertEqual(self.remove(self.admin, **payload).status_code, 400)
        self.assertEqual(
            self.submit("admin-access-remove", self.admin).status_code,
            400,
        )
        self.admin.refresh_from_db()
        self.assertEqual(self.admin.USER_STATUS, User.UserStatus.ACTIVE)

        response = self.remove(self.admin, reason="other", note="Moved teams.")
        self.assertEqual(response.status_code, 200)

    def test_suspended_admins_can_be_removed(self, _send):
        suspended = self.make_user(
            "suspended@example.com",
            status=User.UserStatus.SUSPENDED,
        )
        self.assertEqual(self.remove(suspended).status_code, 200)

    def test_only_active_or_suspended_admins_can_be_removed(self, _send):
        other_super_admin = self.make_user(
            "other-super@example.com",
            User.UserRole.SUPER_ADMIN,
        )
        explorer = self.make_user("explorer@example.com", User.UserRole.EXPLORER)
        merchant = self.make_user("merchant@example.com", User.UserRole.MERCHANT)
        disabled = self.make_user(
            "disabled@example.com",
            status=User.UserStatus.DISABLED,
        )
        recorded = AdminActivity.objects.count()
        for target, expected in (
            (self.super_admin, 403),
            (other_super_admin, 403),
            (explorer, 400),
            (merchant, 400),
            (self.invited, 400),
            (disabled, 400),
        ):
            with self.subTest(email=target.USER_EMAIL):
                previous_status = target.USER_STATUS
                self.assertEqual(self.remove(target).status_code, expected)
                target.refresh_from_db()
                self.assertEqual(target.USER_STATUS, previous_status)
        self.assertEqual(AdminActivity.objects.count(), recorded)

    def test_only_super_admins_can_remove_or_cancel(self, _send):
        other_admin = self.make_user("other-admin@example.com")
        for actor, expected in (
            (other_admin, 403),
            (self.make_user("viewer@example.com", User.UserRole.EXPLORER), 403),
            (None, 401),
        ):
            with self.subTest(actor=actor and actor.USER_ROLE):
                self.client.force_authenticate(actor)
                self.assertEqual(self.remove(self.admin).status_code, expected)
                self.assertEqual(self.cancel(self.invited).status_code, expected)


@patch(SEND_INVITATION)
class CancelAdminInvitationTests(AdminLeavingSetup, APITestCase):
    """Verify cancelled invitations stop working and free their seat."""

    def test_cancelled_link_stops_working_and_the_seat_is_freed(self, _send):
        link = AdminInvitationService.generate_invitation_link(self.invited)
        self.assertEqual(self.used_seats(), 2)

        self.assertEqual(self.cancel(self.invited).status_code, 200)

        self.invited.refresh_from_db()
        self.assertEqual(self.invited.USER_STATUS, User.UserStatus.DISABLED)
        self.assertEqual(self.complete_setup(link).status_code, 400)
        self.assertEqual(self.used_seats(), 1)
        event = self.event(
            AdminActivity.Action.ADMIN_INVITATION_CANCELLED,
            self.invited,
        )
        self.assertEqual(event.AACT_PREVIOUS_STATE, {"status": "pending"})

    def test_only_pending_admins_can_be_cancelled(self, _send):
        pending_explorer = self.make_user(
            "pending-explorer@example.com",
            User.UserRole.EXPLORER,
            User.UserStatus.PENDING,
        )
        for target in (self.admin, pending_explorer):
            self.assertEqual(self.cancel(target).status_code, 400)
        self.assertEqual(self.cancel(self.super_admin).status_code, 403)


@patch(SEND_INVITATION)
class RestoreAdminTests(AdminLeavingSetup, APITestCase):
    """Verify a returning Admin starts again with a new invitation."""

    def test_restored_admin_needs_the_new_invitation_to_sign_in(self, send):
        old_link = AdminInvitationService.generate_invitation_link(self.invited)
        self.cancel(self.invited)
        self.remove(self.admin)

        self.assertEqual(self.restore(self.invited).status_code, 200)
        response = self.restore(self.admin)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.data["data"],
            {
                "id": self.admin.pk,
                "status": "pending",
                "invitation_email_sent": True,
            },
        )
        self.assertEqual(send.call_count, 2)
        self.admin.refresh_from_db()
        self.assertFalse(self.admin.EMAIL_VERIFIED)
        self.assertIsNone(self.admin.EMAIL_VERIFIED_AT)
        self.assertFalse(self.admin.has_usable_password())
        self.assertEqual(self.login(self.admin.USER_EMAIL).status_code, 401)
        self.assertEqual(self.complete_setup(old_link).status_code, 400)
        self.assertTrue(
            self.event(AdminActivity.Action.ADMIN_RESTORED, self.admin),
        )

        new_link = AdminInvitationService.generate_invitation_link(self.admin)
        self.assertEqual(self.complete_setup(new_link).status_code, 200)
        self.assertEqual(self.login(self.admin.USER_EMAIL).status_code, 401)
        self.assertEqual(
            self.login(self.admin.USER_EMAIL, NEW_PASSWORD).status_code,
            200,
        )

    def test_restore_needs_a_free_seat(self, send):
        self.remove(self.admin)
        self.make_admins(2)
        self.assertEqual(self.used_seats(), 3)

        response = self.restore(self.admin)

        self.assertEqual(response.status_code, 400)
        self.assertIn("3 used, limit 3", response.data["message"])
        self.admin.refresh_from_db()
        self.assertEqual(self.admin.USER_STATUS, User.UserStatus.DISABLED)
        send.assert_not_called()

    def test_failed_email_keeps_the_restored_account(self, send):
        self.remove(self.admin)
        send.side_effect = Exception("simulated delivery failure")

        response = self.restore(self.admin)

        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.data["data"]["invitation_email_sent"])
        self.assertIn("resend the invitation", response.data["message"])
        self.admin.refresh_from_db()
        self.assertEqual(self.admin.USER_STATUS, User.UserStatus.PENDING)

    def test_only_super_admins_can_restore(self, send):
        self.remove(self.admin)
        self.client.force_authenticate(self.make_user("other-admin@example.com"))
        self.assertEqual(self.restore(self.admin).status_code, 403)
        send.assert_not_called()

    def test_inviting_a_disabled_admins_email_says_to_restore(self, send):
        self.remove(self.admin)

        response = self.invite(self.admin.USER_EMAIL.upper())

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.data["message"],
            "This email belongs to a disabled Admin. Restore that account instead.",
        )
        send.assert_not_called()

    def test_suspended_admins_and_other_roles_reactivate_as_before(self, send):
        self.make_admins(3)
        accounts = [
            self.make_user("suspended@example.com", status=User.UserStatus.SUSPENDED),
            self.make_user(
                "explorer@example.com",
                User.UserRole.EXPLORER,
                User.UserStatus.DISABLED,
            ),
            self.make_user(
                "merchant@example.com",
                User.UserRole.MERCHANT,
                User.UserStatus.DISABLED,
            ),
        ]
        for account in accounts:
            with self.subTest(role=account.USER_ROLE):
                response = self.restore(account)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(
                    response.data["data"],
                    {"id": account.pk, "status": "active"},
                )
                account.refresh_from_db()
                self.assertTrue(account.EMAIL_VERIFIED)
                self.assertTrue(account.check_password(PASSWORD))
        send.assert_not_called()
