from datetime import timedelta
from tempfile import TemporaryDirectory
from pathlib import Path
from unittest.mock import patch

from django.contrib.gis.geos import Point
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.admin_operations.business_management.serializers.manage_application_serializers import (
    AdminApplicationIdentitySerializer,
)
from apps.admin_operations.business_management.services.manage_application_service import (
    ApplicationService as AdminApplicationService,
)
from apps.authentication.services.email_service import EmailService
from apps.business.models import Business, BusinessEmailVerification, Location
from apps.merchant_application.models import (
    MerchantApplication,
    MerchantApplicationIdentity,
)
from apps.merchant_application.services.application_service import ApplicationService
from apps.merchant_application.services.identity_service import IdentityService
from apps.merchant_application.tests.test_services import MerchantApplicationServiceMixin
from apps.users.models import User

APPLICATION = "/api/merchant/application/business-email/"
BUSINESS = "/api/merchant/business-profile/business-email/"
EMAIL = "hello@sugbobistro.com"


class BusinessEmailTestCase(MerchantApplicationServiceMixin, TestCase):
    """Replace the email provider with a fake that only remembers the last code."""

    def setUp(self):
        super().setUp()
        cache.clear()
        self.addCleanup(cache.clear)
        sender = patch.object(EmailService, "send_business_email_code")
        self.sender = sender.start()
        self.addCleanup(sender.stop)
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def send(self, email=EMAIL, base=APPLICATION, client=None):
        return (client or self.client).post(f"{base}send-code/", {"email": email}, format="json")

    def verify(self, code=None, email=EMAIL, base=APPLICATION, client=None):
        code = code or self.last_code()
        return (client or self.client).post(
            f"{base}verify/", {"email": email, "code": code}, format="json",
        )

    def last_code(self):
        return self.sender.call_args.args[1]

    def wrong_code(self):
        return "000000" if self.last_code() != "000000" else "111111"

    def age_codes(self, **delta):
        """Move sent codes into the past instead of waiting."""
        for row in BusinessEmailVerification.objects.all():
            row.BEVR_SENT_AT -= timedelta(**delta)
            row.BEVR_EXPIRES_AT -= timedelta(**delta)
            row.save()


class ApplicationEmailTests(BusinessEmailTestCase):
    def identity(self):
        return MerchantApplicationIdentity.objects.get(MAPP_ID__USER_ID=self.user)

    def test_code_is_hashed_never_returned_and_can_be_repeated(self):
        IdentityService.save_identity(self.user, self._identity_payload())
        response = self.send()
        self.assertEqual(response.status_code, 200)
        code = self.last_code()
        self.assertRegex(code, r"^[0-9]{6}$")
        self.assertNotIn(code, str(response.data))
        self.assertNotIn(code, BusinessEmailVerification.objects.get().BEVR_CODE_HASH)

        self.assertEqual(self.verify().status_code, 200)
        self.assertTrue(self.identity().is_business_email_verified)
        # The first answer may be lost, so the same code is accepted again.
        self.assertEqual(self.verify().status_code, 200)
        self.assertEqual(self.verify(self.wrong_code()).status_code, 400)

    def test_repeated_code_does_not_verify_an_address_that_was_replaced(self):
        IdentityService.save_identity(self.user, self._identity_payload())
        self.send()
        self.verify()
        IdentityService.save_identity(self.user, {"MIDN_BUSINESS_EMAIL": "new@example.com"})
        self.assertEqual(self.verify().status_code, 400)
        self.assertFalse(self.identity().is_business_email_verified)

    def test_typing_the_verified_address_back_keeps_it_verified(self):
        self.send()
        self.verify()
        self.send(email="other@example.com")
        IdentityService.save_identity(self.user, self._identity_payload())
        self.assertTrue(self.identity().is_business_email_verified)

    def test_confirmed_account_email_needs_no_code(self):
        self.user.EMAIL_VERIFIED = True
        self.user.save()
        response = self.send(email=self.user.USER_EMAIL)
        self.assertTrue(response.data["data"]["verified"])
        self.sender.assert_not_called()
        payload = {**self._identity_payload(), "MIDN_BUSINESS_EMAIL": self.user.USER_EMAIL}
        IdentityService.save_identity(self.user, payload)
        self.assertTrue(self.identity().is_business_email_verified)

        # A draft saved before this rule is marked as soon as the merchant asks.
        MerchantApplicationIdentity.objects.update(MIDN_BUSINESS_EMAIL_VERIFIED_AT=None)
        self.send(email=self.user.USER_EMAIL)
        self.assertTrue(self.identity().is_business_email_verified)

    def test_unconfirmed_account_email_still_needs_a_code(self):
        self.user.EMAIL_VERIFIED = False
        self.user.save()
        self.assertFalse(self.send(email=self.user.USER_EMAIL).data["data"]["verified"])
        self.sender.assert_called_once()
        payload = {**self._identity_payload(), "MIDN_BUSINESS_EMAIL": self.user.USER_EMAIL}
        IdentityService.save_identity(self.user, payload)
        self.assertFalse(self.identity().is_business_email_verified)

    def test_code_can_be_verified_before_the_first_save(self):
        self.send()
        self.verify()
        IdentityService.save_identity(self.user, self._identity_payload())
        self.assertTrue(self.identity().is_business_email_verified)

    def test_domain_case_and_spaces_do_not_matter(self):
        self.assertEqual(self.send(email="  hello@SugboBistro.COM ").data["data"]["email"], EMAIL)
        self.assertEqual(self.verify().status_code, 200)

    def test_five_wrong_tries_lock_the_code(self):
        self.send()
        for _ in range(5):
            response = self.verify(self.wrong_code())
            self.assertEqual(response.status_code, 400)
        self.assertIn("Send a new code", response.data["message"])
        self.assertEqual(self.verify().status_code, 400)

    def test_expired_code_is_refused(self):
        self.send()
        self.age_codes(minutes=11)
        self.assertEqual(self.verify().status_code, 400)

    def test_new_code_cancels_the_old_one(self):
        self.send()
        old = self.last_code()
        self.age_codes(seconds=61)
        with patch(
            "apps.business.services.business_email_verification_service.secrets.randbelow",
            return_value=(int(old) + 1) % 1_000_000,
        ):
            self.assertEqual(self.send().status_code, 200)
        self.assertEqual(self.verify(old).status_code, 400)
        self.assertEqual(self.verify().status_code, 200)

    def test_sends_wait_a_minute_and_stop_after_five_an_hour(self):
        self.assertEqual(self.send().status_code, 200)
        response = self.send()
        self.assertEqual(response.status_code, 429)
        self.assertLessEqual(response.data["errors"]["retry_after"], 60)
        for _ in range(4):
            self.age_codes(seconds=61)
            self.assertEqual(self.send().status_code, 200)
        self.age_codes(seconds=61)
        self.assertEqual(self.send().status_code, 429)

    def test_a_typo_can_be_fixed_at_once_but_five_an_hour_still_apply(self):
        for number in range(5):
            self.assertEqual(self.send(email=f"shop{number}@example.com").status_code, 200)
        self.assertEqual(self.send(email="shop5@example.com").status_code, 429)

    def test_address_limit_covers_other_accounts(self):
        self.send()
        other = APIClient()
        other.force_authenticate(self._other_user())
        self.assertEqual(self.send(client=other).status_code, 429)

    def _other_user(self):
        return User.objects.create_user(
            email="someone@example.com", password="StrongPassword123!",
            USER_FNAME="Some", USER_LNAME="One",
            USER_ROLE=User.UserRole.EXPLORER, USER_STATUS=User.UserStatus.ACTIVE,
        )

    def test_another_account_cannot_use_the_code(self):
        self.send()
        other = APIClient()
        other.force_authenticate(self._other_user())
        self.assertEqual(self.verify(client=other).status_code, 400)

    def test_code_does_not_verify_a_different_address(self):
        self.send()
        self.assertEqual(self.verify(email="other@example.com").status_code, 400)

    def test_address_of_another_account_gets_the_same_answer(self):
        self._other_user()
        self.assertEqual(self.send(email="someone@example.com").status_code, 200)

    def test_changing_the_address_clears_verified_and_old_proof_is_not_reused(self):
        IdentityService.save_identity(self.user, self._identity_payload())
        self.send()
        self.verify()
        for email in ("new@example.com", EMAIL):
            IdentityService.save_identity(self.user, {"MIDN_BUSINESS_EMAIL": email})
            self.assertFalse(self.identity().is_business_email_verified)

    def test_failed_send_is_reported_and_can_be_retried_at_once(self):
        self.sender.side_effect = RuntimeError("provider refused")
        response = self.send()
        self.assertEqual(response.status_code, 503)
        self.assertIn("not sent", response.data["message"])
        self.assertFalse(BusinessEmailVerification.objects.exists())
        self.sender.side_effect = None
        self.assertEqual(self.send().status_code, 200)

    def test_draft_saves_unverified_but_submission_is_refused(self):
        application = self._build_complete_application()
        MerchantApplicationIdentity.objects.update(MIDN_BUSINESS_EMAIL_VERIFIED_AT=None)
        response = self.client.post("/api/merchant/application/submit/")
        self.assertEqual(response.status_code, 400)
        self.assertIn("business_email", response.data["errors"])
        self.send()
        self.verify()
        self.assertEqual(self.client.post("/api/merchant/application/submit/").status_code, 200)
        application.refresh_from_db()
        self.assertEqual(self.send().status_code, 400)

    def test_application_submitted_before_this_change_can_still_be_approved(self):
        application = ApplicationService.submit_application(self._build_complete_application())
        MerchantApplicationIdentity.objects.update(MIDN_BUSINESS_EMAIL_VERIFIED_AT=None)
        self.assertFalse(
            AdminApplicationIdentitySerializer(self.identity()).data["business_email_verified"],
        )
        reviewer = User.objects.create_user(
            email="admin@example.com", password="StrongPassword123!",
            USER_FNAME="Ad", USER_LNAME="Min",
            USER_ROLE=User.UserRole.ADMIN, USER_STATUS=User.UserStatus.ACTIVE,
        )
        submission = application.submissions.get()
        AdminApplicationService.approve_application(
            application.pk, reviewer, expected_submission_id=submission.pk,
        )
        business = Business.objects.get(USER_ID=self.user)
        self.assertEqual(business.BUSN_EMAIL, EMAIL)
        self.assertFalse(business.is_email_verified)


class ApprovedBusinessEmailTests(BusinessEmailTestCase):
    def setUp(self):
        super().setUp()
        self.user.USER_ROLE = User.UserRole.MERCHANT
        self.user.save()
        self.business = Business.objects.create(
            BUSN_NAME="Sugbo Bistro", BUSN_CONTACT_NUMBER="09171234567",
            BUSN_EMAIL="old@example.com", USER_ID=self.user, CTGRY_ID=self.category,
            LOCT_ID=Location.objects.create(
                LOCT_POINT=Point(123.8854, 10.3157, srid=4326), LOCT_ADDRESS="Gorordo Avenue",
            ),
        )

    def test_existing_business_keeps_its_email_and_can_verify_it(self):
        self.assertFalse(self.business.is_email_verified)
        self.send("old@example.com", BUSINESS)
        self.assertEqual(self.verify(None, "old@example.com", BUSINESS).status_code, 200)
        self.business.refresh_from_db()
        self.assertTrue(self.business.is_email_verified)

    def test_new_address_replaces_the_old_one_only_after_its_code(self):
        self.send("new@example.com", BUSINESS)
        self.business.refresh_from_db()
        self.assertEqual(self.business.BUSN_EMAIL, "old@example.com")
        self.verify(self.wrong_code(), "new@example.com", BUSINESS)
        self.business.refresh_from_db()
        self.assertEqual(self.business.BUSN_EMAIL, "old@example.com")
        self.verify(None, "new@example.com", BUSINESS)
        self.business.refresh_from_db()
        self.assertEqual(self.business.BUSN_EMAIL, "new@example.com")
        self.assertTrue(self.business.is_email_verified)

    def test_confirmed_account_email_switches_without_a_code(self):
        self.user.EMAIL_VERIFIED = True
        self.user.save()
        self.send(self.user.USER_EMAIL, BUSINESS)
        self.sender.assert_not_called()
        self.business.refresh_from_db()
        self.assertEqual(self.business.BUSN_EMAIL, self.user.USER_EMAIL)
        self.assertTrue(self.business.is_email_verified)

    def test_application_code_cannot_change_the_business(self):
        self.send("new@example.com", APPLICATION)
        self.assertEqual(self.verify(None, "new@example.com", BUSINESS).status_code, 400)

    def test_suspended_business_cannot_ask_for_a_code(self):
        self.business.BUSN_STATUS = Business.BusinessStatus.SUSPENDED
        self.business.save()
        self.assertEqual(self.send(base=BUSINESS).status_code, 403)


class LocalEmailFolderTests(TestCase):
    def test_local_folder_receives_the_code_and_the_provider_is_not_called(self):
        with TemporaryDirectory() as folder, override_settings(LOCAL_EMAIL_DIR=folder), patch(
            "apps.authentication.services.email_service.resend.Emails.send",
        ) as provider:
            EmailService.send_business_email_code("a@example.com", "123456", 10)
            provider.assert_not_called()
            text = "".join(file.read_text() for file in Path(folder).iterdir())
        self.assertIn("123456", text)
        self.assertIn("10 minutes", text)
