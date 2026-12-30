from apps.merchant_application.models import MerchantApplicationLocation
from apps.merchant_application.tests.test_services import (
    MerchantApplicationServiceMixin,
)
from core.tests.assertions import APIResponseAssertionsMixin
from django.urls import reverse
from rest_framework.test import APITestCase


class ApplicationLocationViewTests(
    MerchantApplicationServiceMixin,
    APIResponseAssertionsMixin,
    APITestCase,
):
    def setUp(self):
        super().setUp()
        self.client.force_authenticate(user=self.user)
        self.url = reverse("application-location")
        self.valid_payload = {
            "province": "Cebu",
            "city": "Cebu City",
            "barangay": "Lahug",
            "street_address": "Gorordo Avenue",
            "unit": "Unit 4B",
            "latitude": 10.3157,
            "longitude": 123.8854,
            "landmarks": [
                {
                    "name": "Ayala Center Cebu",
                    "address": "Cebu Business Park, Cebu City",
                    "latitude": 10.3150,
                    "longitude": 123.9056,
                    "source": "google",
                    "place_id": "ChIJ123",
                }
            ],
        }

    def test_location_save_returns_not_found_when_step_one_is_missing(self):
        response = self.client.patch(
            self.url,
            self.valid_payload,
            format="json",
        )

        self.assertErrorResponse(
            response,
            message="Complete Step 1 (Business Identity) before adding a location.",
            code="APPLICATION_NOT_FOUND",
            status_code=404,
        )

    def test_location_save_creates_location_and_landmarks(self):
        self._create_identity()

        response = self.client.patch(
            self.url,
            self.valid_payload,
            format="json",
        )

        self.assertSuccessResponse(
            response,
            message="Location and landmarks saved successfully.",
        )

        self.assertEqual(
            response.data["data"]["province"],
            "Cebu",
        )

        self.assertEqual(
            MerchantApplicationLocation.objects.count(),
            1,
        )

    def test_location_save_updates_existing_location_partially(self):
        self._create_identity()

        self.client.patch(
            self.url,
            self.valid_payload,
            format="json",
        )

        response = self.client.patch(
            self.url,
            {
                "city": "Mandaue City",
            },
            format="json",
        )

        self.assertSuccessResponse(
            response,
            message="Location and landmarks saved successfully.",
        )

        self.assertEqual(
            response.data["data"]["province"],
            "Cebu",
        )

        self.assertEqual(
            response.data["data"]["city"],
            "Mandaue City",
        )


    def test_location_save_rejects_missing_coordinates_on_first_save(self):
        self._create_identity()

        payload = {
            "province": "Cebu",
            "city": "Cebu City",
            "barangay": "Lahug",
            "street_address": "Gorordo Avenue",
        }

        response = self.client.patch(
            self.url,
            payload,
            format="json",
        )

        self.assertEqual(
            response.status_code,
            400,
        )

        self.assertFalse(
            MerchantApplicationLocation.objects.filter(
                MAPP_ID__USER_ID=self.user,
            ).exists()
        )


    def test_location_save_requires_authentication(self):
        self.client.force_authenticate(user=None)

        response = self.client.patch(
            self.url,
            self.valid_payload,
            format="json",
        )

        self.assertEqual(
            response.status_code,
            401,
        )

    def test_arrival_details_save_and_read_back_without_publishing_business(self):
        application, _ = self._create_identity()
        self.valid_payload["landmarks"][0].update(
            is_arrival_point=True,
            access_directions="  Enter the green gate beside the bakery.  ",
        )
        response = self.client.patch(self.url, self.valid_payload, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data["data"]["landmarks"][0]["is_arrival_point"])
        self.assertEqual(response.data["data"]["landmarks"][0]["access_directions"], "Enter the green gate beside the bakery.")
        application.refresh_from_db()
        self.assertIsNone(application.BUSN_ID)
        landmark = application.location.landmarks.get()
        self.assertTrue(landmark.MLMK_IS_ARRIVAL_POINT)
        from apps.merchant_application.serializers.application_location_serializers import ApplicationLocationReadSerializer
        self.assertEqual(ApplicationLocationReadSerializer(application.location).data["landmarks"][0]["access_directions"], landmark.MLMK_ACCESS_DIRECTIONS)

    def test_arrival_selection_rejects_blank_directions(self):
        self._create_identity()
        self.valid_payload["landmarks"][0].update(is_arrival_point=True, access_directions="   ")
        response = self.client.patch(self.url, self.valid_payload, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertFalse(MerchantApplicationLocation.objects.exists())

    def test_arrival_selection_rejects_multiple_landmarks(self):
        self._create_identity()
        landmark = self.valid_payload["landmarks"][0]
        landmark.update(is_arrival_point=True, access_directions="Enter the green gate.")
        self.valid_payload["landmarks"].append({**landmark, "name": "Other landmark"})
        response = self.client.patch(self.url, self.valid_payload, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertFalse(MerchantApplicationLocation.objects.exists())

    def _save_note(self, **changes):
        """Save the single landmark with changes and return its response data."""
        self.valid_payload["landmarks"][0].update(changes)
        response = self.client.patch(self.url, self.valid_payload, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        return response.data["data"]["landmarks"][0]

    def test_ordinary_landmark_keeps_its_own_note(self):
        self._create_identity()
        landmark = self._save_note(access_directions="  Take the alley on the left.  ")
        self.assertFalse(landmark["is_arrival_point"])
        self.assertEqual(landmark["access_directions"], "Take the alley on the left.")
        self.assertEqual(
            self._save_note(access_directions="Take the stairs.")["access_directions"],
            "Take the stairs.",
        )

    def test_note_over_the_limit_is_rejected(self):
        self._create_identity()
        self.valid_payload["landmarks"][0]["access_directions"] = "a" * 1001
        response = self.client.patch(self.url, self.valid_payload, format="json")
        self.assertEqual(response.status_code, 400)

    def test_older_app_request_keeps_a_saved_note(self):
        """Older versions send blank or missing notes for ordinary landmarks."""
        self._create_identity()
        self._save_note(access_directions="Take the stairs.")
        self.assertEqual(
            self._save_note(access_directions="")["access_directions"],
            "Take the stairs.",
        )
        del self.valid_payload["landmarks"][0]["access_directions"]
        self.assertEqual(self._save_note()["access_directions"], "Take the stairs.")

    def test_merchant_can_clear_a_saved_note(self):
        self._create_identity()
        self._save_note(access_directions="Take the stairs.")
        landmark = self._save_note(access_directions="", clear_directions=True)
        self.assertEqual(landmark["access_directions"], "")
        self.assertNotIn("clear_directions", landmark)

    def test_moved_pin_does_not_carry_over_a_blank_note(self):
        self._create_identity()
        self._save_note(access_directions="Take the stairs.")
        self.valid_payload["latitude"] += 0.0005
        self.assertEqual(self._save_note(access_directions="")["access_directions"], "")

    def test_changing_the_arrival_landmark_keeps_both_notes(self):
        self._create_identity()
        first = self.valid_payload["landmarks"][0]
        first.update(is_arrival_point=True, access_directions="Enter the green gate.")
        second = {**first, "name": "Other landmark", "place_id": "other-place",
                  "is_arrival_point": False, "access_directions": "Take the stairs."}
        self.valid_payload["landmarks"].append(second)
        self.client.patch(self.url, self.valid_payload, format="json")
        first["is_arrival_point"] = False
        second["is_arrival_point"] = True
        response = self.client.patch(self.url, self.valid_payload, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(
            [(item["is_arrival_point"], item["access_directions"])
             for item in response.data["data"]["landmarks"]],
            [(False, "Enter the green gate."), (True, "Take the stairs.")],
        )

    def test_removed_landmark_loses_its_note(self):
        application, _ = self._create_identity()
        self._save_note(access_directions="Take the stairs.")
        self.valid_payload["landmarks"] = []
        self.client.patch(self.url, self.valid_payload, format="json")
        application.refresh_from_db()
        self.assertFalse(application.location.landmarks.exists())


    def test_barangay_is_required_and_rejects_unsupported_values(self):
        self._create_identity()
        for value in [None, "", "Mandaue", "lahug", "0730600041"]:
            payload = {**self.valid_payload}
            if value is None:
                payload.pop("barangay")
            else:
                payload["barangay"] = value
            response = self.client.patch(self.url, payload, format="json")
            self.assertEqual(response.status_code, 400, value)
            self.assertIn("barangay", response.data["errors"])
        self.assertFalse(MerchantApplicationLocation.objects.exists())

    def test_barangay_change_persists_without_moving_pin(self):
        self._create_identity()
        self.client.patch(self.url, self.valid_payload, format="json")
        response = self.client.patch(self.url, {"barangay": "Mabolo"}, format="json")
        self.assertEqual(response.status_code, 200)
        location = MerchantApplicationLocation.objects.get()
        self.assertEqual(location.MLOC_BARANGAY, "Mabolo")
        self.assertEqual(location.MLOC_POINT.y, self.valid_payload["latitude"])
        self.assertEqual(location.MLOC_POINT.x, self.valid_payload["longitude"])
        self.assertEqual(response.data["data"]["barangay"], "Mabolo")

    def test_all_official_barangays_can_be_saved(self):
        from apps.shared.cebu_city_barangays import REFERENCE
        self._create_identity()
        self.assertEqual(len(REFERENCE["barangays"]), 80)
        for barangay in REFERENCE["barangays"]:
            payload = {**self.valid_payload, "barangay": barangay["name"], "landmarks": []}
            response = self.client.patch(self.url, payload, format="json")
            self.assertEqual(response.status_code, 200, barangay)
            self.assertEqual(response.data["data"]["barangay"], barangay["name"])

    def test_changed_pin_requires_explicit_barangay_confirmation(self):
        self._create_identity()
        self.client.patch(self.url, self.valid_payload, format="json")
        response = self.client.patch(self.url, {"latitude": 10.32, "longitude": 123.89}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("barangay", response.data["errors"])

    def test_legacy_blank_remains_readable_but_requires_completion_on_edit(self):
        from apps.merchant_application.serializers.application_location_serializers import ApplicationLocationReadSerializer
        self._create_identity()
        self.client.patch(self.url, self.valid_payload, format="json")
        location = MerchantApplicationLocation.objects.get()
        location.MLOC_BARANGAY = ""
        location.save(update_fields=["MLOC_BARANGAY"])
        self.assertEqual(ApplicationLocationReadSerializer(location).data["barangay"], "")
        response = self.client.patch(self.url, {"unit": "2F"}, format="json")
        self.assertEqual(response.status_code, 400)
        response = self.client.patch(self.url, {"barangay": "Lahug"}, format="json")
        self.assertEqual(response.status_code, 200)

    def test_valid_barangay_does_not_bypass_service_area_check(self):
        self._create_identity()
        payload = {**self.valid_payload, "latitude": 14.6, "longitude": 121.0}
        response = self.client.patch(self.url, payload, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertFalse(MerchantApplicationLocation.objects.exists())

    def test_stored_invalid_barangay_cannot_be_submitted(self):
        from apps.merchant_application.services.application_service import ApplicationService
        from rest_framework.exceptions import ValidationError
        application, _ = self._create_identity()
        self.client.patch(self.url, self.valid_payload, format="json")
        MerchantApplicationLocation.objects.update(MLOC_BARANGAY="Unsupported")
        application.refresh_from_db()
        with self.assertRaises(ValidationError) as raised:
            ApplicationService.validate_application_for_submission(application)
        self.assertIn("barangay", raised.exception.detail)
