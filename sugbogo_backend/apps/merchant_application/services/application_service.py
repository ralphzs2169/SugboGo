from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.shared.cebu_city_barangays import BARANGAY_NAMES

from apps.merchant_application.models import (
    MerchantApplication,
    MerchantApplicationDocument,
    MerchantApplicationFeedback,
    MerchantApplicationOperatingHours,
    MerchantApplicationPhotos,
    MerchantApplicationReview,
    MerchantApplicationSubmission,
)
from apps.users.models import User
from apps.notifications.services.admin_notification_service import AdminNotificationService
from apps.merchant_application.utils.section_fingerprints import get_section_fingerprints
from apps.merchant_application.services.duplicate_detection_service import (
    DuplicateDetectionService,
)


class ApplicationService:
    """Service class for handling merchant application operations."""
    
    @staticmethod
    def get_current_application(user):
        """
        Retrieve the current merchant application with all relationships
        required by the application detail serializer eagerly loaded.
        """
        return (
            MerchantApplication.objects
            .select_related(
                "identity",
                "identity__CLUS_ID",
                "identity__CTGRY_ID",
                "location",
            )
            .prefetch_related(
                "identity__specialty_tags",
                "location__landmarks",
                "operating_hours",
                "photos",
                "documents",
                "reviews__feedback",
            )
            .filter(USER_ID=user)
            .order_by("-MAPP_CREATED_AT")
            .first()
        ) 
    

    @staticmethod
    def mark_section_updated(application, field_name):
        setattr(application, field_name, timezone.now())
        application.save(
            update_fields=[
                field_name,
                "MAPP_UPDATED_AT",
            ]
        )

    @staticmethod
    def validate_application_editable(application):
        """Allow merchant changes only while drafting or correcting a rejection."""
        if application.MAPP_STATUS not in (
            MerchantApplication.ApplicationStatus.DRAFT,
            MerchantApplication.ApplicationStatus.REJECTED,
        ):
            raise ValidationError(
                "This application is under review or has already been approved."
            )


    @staticmethod
    def acknowledge_merchant_mode(application, user):
        """
        Mark an approved merchant application as acknowledged for
        Merchant Mode access.
        """
        if application.MAPP_STATUS != MerchantApplication.ApplicationStatus.APPROVED:
            raise ValidationError(
                "Only approved applications can be acknowledged."
            )

        if user.USER_ROLE != User.UserRole.MERCHANT:
            raise ValidationError(
                "Merchant mode is only available to merchant accounts."
            )

        if not application.MAPP_MERCHANT_MODE_ACKNOWLEDGED:
            application.MAPP_MERCHANT_MODE_ACKNOWLEDGED = True
            application.save(
                update_fields=[
                    "MAPP_MERCHANT_MODE_ACKNOWLEDGED",
                    "MAPP_UPDATED_AT",
                ]
            )

        return application
    
    @staticmethod
    def mark_step_completed(application, step):
        """
        Recalculate persisted progress after a section changes.
        """
        del step
        application.MAPP_HIGHEST_COMPLETED_STEP = (
            ApplicationService.get_highest_completed_step(application)
        )
        application.save(
            update_fields=[
                "MAPP_HIGHEST_COMPLETED_STEP",
                "MAPP_UPDATED_AT",
            ]
        )

    @staticmethod
    def get_highest_completed_step(application):
        """Derive the resume step from the application's saved records."""
        identity = getattr(application, "identity", None)
        if identity is None or not all(
            (
                identity.MIDN_BUSINESS_NAME,
                identity.MIDN_BUSINESS_DESCRIPTION,
                identity.MIDN_CONTACT_NUMBER,
                identity.MIDN_REPRESENTATIVE_NAME,
                identity.MIDN_REPRESENTATIVE_ROLE,
                identity.CLUS_ID_id,
                identity.CTGRY_ID_id,
            )
        ) or identity.specialty_tags.count() != 3:
            return 0

        location = getattr(application, "location", None)
        if location is None or location.MLOC_POINT is None or not all(
            (
                location.MLOC_PROVINCE,
                location.MLOC_CITY,
                location.MLOC_BARANGAY,
                location.MLOC_STREET_ADDRESS,
            )
        ):
            return 1

        operating_hours = MerchantApplicationOperatingHours.objects.filter(
            MAPP_ID=application
        )
        if operating_hours.count() != 7 or not operating_hours.filter(
            MHRS_IS_OPEN=True
        ).exists():
            return 2

        if not MerchantApplicationPhotos.objects.filter(
            MAPP_ID=application,
            MPHT_CATEGORY=MerchantApplicationPhotos.PhotoCategory.STOREFRONT,
        ).exists():
            return 3

        if not MerchantApplicationDocument.objects.filter(
            MAPP_ID=application,
            MDOC_DOCUMENT_TYPE=(
                MerchantApplicationDocument.DocumentType.BUSINESS_REGISTRATION
            ),
        ).exists():
            return 4

        return 5

    @staticmethod
    def validate_step_access(application, step_number):
        """
        Validate that the user has access to the specified step of the application.

        Raises a ValidationError if the user does not have access.
        """
        ApplicationService.validate_application_editable(application)

        if application.MAPP_HIGHEST_COMPLETED_STEP < step_number - 1:
            raise ValidationError(
                f"Complete Step {application.MAPP_HIGHEST_COMPLETED_STEP + 1} first."
            )
        
    @staticmethod
    def validate_category_alignment(category, cluster_id):
        """Require the selected category to belong to the application cluster."""
        if category.CLUS_ID_id != cluster_id:
            raise ValidationError({
                "business_category_id": (
                    "The selected category must belong to the selected cluster."
                ),
            })

    @staticmethod
    def validate_application_for_submission(application):
        """
        Validate the persisted application state before submission.
        """

        errors = {}

        # Step 1 — Business Identity
        identity = getattr(application, "identity", None)

        if identity is None:
            errors["identity"] = "Business identity is required."
        else:
            ApplicationService.validate_category_alignment(
                identity.CTGRY_ID,
                identity.CLUS_ID_id,
            )
            if identity.specialty_tags.count() != 3:
                errors["specialty_tags"] = "Exactly 3 specialty tags are required."
            if not identity.is_business_email_verified:
                errors["business_email"] = "Verify your business email before submitting."


        # Step 2 — Business Location
        location = getattr(application, "location", None)

        if location is None:
            errors["location"] = "Business location is required."
        else:
            if location.MLOC_POINT is None:
                errors["location"] = "Business location coordinates are required."
            if location.MLOC_BARANGAY not in BARANGAY_NAMES:
                errors["barangay"] = "Select a valid Cebu City barangay before submitting."

        # Step 3 — Operating Hours
        hours_count = MerchantApplicationOperatingHours.objects.filter(
            MAPP_ID=application
        ).count()

        if hours_count == 0:
            errors["operating_hours"] = "Operating hours are required."
        else:
            if hours_count < 7:
                errors["operating_hours"] = "Operating hours for all 7 days are required."

        # Step 4 — Business Photos
        storefront_count = MerchantApplicationPhotos.objects.filter(
            MAPP_ID=application,
            MPHT_CATEGORY=MerchantApplicationPhotos.PhotoCategory.STOREFRONT,
        ).count()

        if storefront_count < 1:
            errors["photos"] = "At least one storefront photo is required."

        # Step 5 — Verification Documents
        registration_exists = MerchantApplicationDocument.objects.filter(
            MAPP_ID=application,
            MDOC_DOCUMENT_TYPE=(
                MerchantApplicationDocument.DocumentType.BUSINESS_REGISTRATION
            ),
        ).exists()

        if not registration_exists:
            errors["documents"] = "Business registration document is required."

        if errors:
            raise ValidationError(errors)

  

    @staticmethod
    @transaction.atomic
    def submit_application(application):
        """
        Submit or resubmit a merchant application.

        Draft applications may be submitted for the first time.
        Rejected applications may be resubmitted after addressing
        the administrator's previous feedback.
        """

        # Lock the application row to prevent concurrent submissions
        application = (
            MerchantApplication.objects
            .select_for_update()
            .get(MAPP_ID=application.MAPP_ID)
        )

        if application.MAPP_STATUS not in (
            MerchantApplication.ApplicationStatus.DRAFT,
            MerchantApplication.ApplicationStatus.REJECTED,
        ):
            raise ValidationError(
                "This application can no longer be submitted."
            )

        # Check if the application is being resubmitted after rejection
        if application.MAPP_STATUS == MerchantApplication.ApplicationStatus.REJECTED:
            # Check if all sections with feedback have been updated
            latest_review = (
                MerchantApplicationReview.objects
                .filter(
                    MAPP_ID=application,
                    MAREV_DECISION=MerchantApplicationReview.Decision.REJECTED,
                )
                .prefetch_related("feedback")
                .order_by("-MAREV_REVIEWED_AT")
                .first()
            )

            if latest_review:
                changed_sections = ApplicationService.get_changed_sections(latest_review)
                incomplete_feedback = [
                    feedback
                    for feedback in latest_review.feedback.all()
                    if feedback.MAPF_SECTION not in changed_sections
                ]

                if incomplete_feedback:
                    raise ValidationError({
                        "resubmission": (
                            "All sections requiring changes must be updated "
                            "before resubmitting."
                        )
                    })

        ApplicationService.mark_step_completed(application, step=None)

        if application.MAPP_HIGHEST_COMPLETED_STEP < 5:
            raise ValidationError(
                f"Complete Step {application.MAPP_HIGHEST_COMPLETED_STEP + 1} first."
            )

        ApplicationService.validate_application_for_submission(
            application
        )

        submitted_at = timezone.now()
        submission_number = application.MAPP_SUBMISSION_COUNT + 1

        application.MAPP_STATUS = (
            MerchantApplication.ApplicationStatus.SUBMITTED
        )
        application.MAPP_SUBMITTED_AT = submitted_at
        application.MAPP_REVIEWED_AT = None
        application.MAPP_SUBMISSION_COUNT = submission_number

        application.save(
            update_fields=[
                "MAPP_STATUS",
                "MAPP_SUBMITTED_AT",
                "MAPP_REVIEWED_AT",
                "MAPP_SUBMISSION_COUNT",
                "MAPP_UPDATED_AT",
            ]
        )

        submission = MerchantApplicationSubmission.objects.create(
            MAPP_ID=application,
            MASUB_SUBMISSION_NUMBER=submission_number,
            MASUB_SUBMITTED_AT=submitted_at,
            MASUB_DUPLICATE_EVIDENCE=DuplicateDetectionService.find_candidates(application),
        )
        AdminNotificationService.merchant_application_submitted(submission)

        return application
    
    @staticmethod
    def get_section_updated_at(application, section):
        """Return the last update timestamp for an application section."""

        return {
            MerchantApplicationFeedback.Section.IDENTITY:
                application.MAPP_IDENTITY_UPDATED_AT,

            MerchantApplicationFeedback.Section.LOCATION:
                application.MAPP_LOCATION_UPDATED_AT,

            MerchantApplicationFeedback.Section.OPERATING_HOURS:
                application.MAPP_OPERATING_HOURS_UPDATED_AT,

            MerchantApplicationFeedback.Section.PHOTOS:
                application.MAPP_PHOTOS_UPDATED_AT,

            MerchantApplicationFeedback.Section.DOCUMENTS:
                application.MAPP_DOCUMENTS_UPDATED_AT,
        }.get(section)


    @staticmethod
    def has_section_changed_after_review(feedback):
        """Compare current saved content with the section rejected by the reviewer."""
        return feedback.MAPF_SECTION in ApplicationService.get_changed_sections(feedback.MAREV_ID)

    @staticmethod
    def get_changed_sections(review, *, fingerprint_cache=None):
        """Return content changes, optionally sharing reads within one response."""
        baseline = review.MAREV_SECTION_FINGERPRINTS
        if not baseline:
            return []
        cache = fingerprint_cache if fingerprint_cache is not None else {}
        key = (review._state.db, review.MAPP_ID_id)
        if key not in cache:
            cache[key] = get_section_fingerprints(review.MAPP_ID_id, using=review._state.db)
        return [section for section, fingerprint in baseline.items()
                if cache[key].get(section) != fingerprint]
