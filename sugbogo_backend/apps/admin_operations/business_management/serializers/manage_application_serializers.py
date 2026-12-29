from rest_framework import serializers

from apps.admin_operations.business_management.serializers.mixins.application_queue import (
    ApplicationQueueSerializerMixin,
)
from apps.business.models import SpecialtyTag
from apps.merchant_application.models import (
    MerchantApplication,
    MerchantApplicationFeedback,
    MerchantApplicationIdentity,
    MerchantApplicationReview,
)
from apps.merchant_application.serializers.application_location_serializers import (
    ApplicationLocationReadSerializer,
)
from apps.merchant_application.serializers.document_serializers import (
    ApplicationDocumentSerializer,
)
from apps.merchant_application.serializers.feedback_serializers import (
    MerchantApplicationFeedbackSerializer,
)
from apps.merchant_application.serializers.operating_hours_serializers import (
    ApplicationOperatingHoursReadSerializer,
)
from apps.merchant_application.serializers.photo_serializers import (
    ApplicationPhotoSerializer,
)
from apps.merchant_application.services.application_service import ApplicationService
from apps.users.models import User


class AdminApplicationSpecialtyTagSerializer(serializers.ModelSerializer):
    """Read serializer for specialty tags displayed during application review."""

    id = serializers.IntegerField(
        source="TAG_ID",
        read_only=True,
    )
    name = serializers.CharField(
        source="TAG_NAME",
        read_only=True,
    )
    color = serializers.CharField(
        source="TAG_COLOR",
        read_only=True,
    )

    class Meta:
        model = SpecialtyTag
        fields = (
            "id",
            "name",
            "color",
        )


class AdminApplicationIdentitySerializer(serializers.ModelSerializer):
    """Read serializer for business identity during admin application review."""

    business_name = serializers.CharField(
        source="MIDN_BUSINESS_NAME",
        read_only=True,
    )
    business_description = serializers.CharField(
        source="MIDN_BUSINESS_DESCRIPTION",
        read_only=True,
    )
    contact_number = serializers.CharField(
        source="MIDN_CONTACT_NUMBER",
        read_only=True,
    )
    business_email = serializers.CharField(
        source="MIDN_BUSINESS_EMAIL",
        read_only=True,
    )
    business_email_verified = serializers.BooleanField(
        source="is_business_email_verified",
        read_only=True,
    )
    website = serializers.CharField(
        source="MIDN_WEBSITE",
        read_only=True,
    )
    representative_name = serializers.CharField(
        source="MIDN_REPRESENTATIVE_NAME",
        read_only=True,
    )
    representative_role = serializers.CharField(
        source="MIDN_REPRESENTATIVE_ROLE",
        read_only=True,
    )

    business_cluster_id = serializers.IntegerField(
        source="CLUS_ID_id",
        read_only=True,
    )
    business_cluster_name = serializers.CharField(
        source="CLUS_ID.CLUS_NAME",
        read_only=True,
    )
    business_cluster_icon = serializers.CharField(
        source="CLUS_ID.CLUS_ICON",
        read_only=True,
    )

    business_category_id = serializers.IntegerField(
        source="CTGRY_ID_id",
        read_only=True,
    )
    business_category_name = serializers.CharField(
        source="CTGRY_ID.CTGRY_NAME",
        read_only=True,
    )

    specialty_tags = AdminApplicationSpecialtyTagSerializer(
        many=True,
        read_only=True,
    )

    class Meta:
        model = MerchantApplicationIdentity
        fields = (
            "business_name",
            "business_description",
            "contact_number",
            "business_email",
            "business_email_verified",
            "website",
            "representative_name",
            "representative_role",
            "business_cluster_id",
            "business_cluster_name",
            "business_cluster_icon",
            "business_category_id",
            "business_category_name",
            "specialty_tags",
        )

class ApplicationSubmitterSerializer(serializers.ModelSerializer):
    name = serializers.CharField(source="full_name", read_only=True)
    email = serializers.EmailField(source="USER_EMAIL", read_only=True)
    avatar_url = serializers.SerializerMethodField()
    avatar_key = serializers.CharField(
        source="USER_AVATAR_KEY",
        read_only=True,
        allow_null=True,
    )

    class Meta:
        model = User
        fields = (
            "name",
            "email",
            "avatar_url",
            "avatar_key",
        )

    def get_avatar_url(self, obj):
        return obj.avatar_url

        
class AdminMerchantApplicationListSerializer(
    ApplicationQueueSerializerMixin,
    serializers.ModelSerializer,
):
    """Lightweight serializer for the administrator application table."""

    id = serializers.IntegerField(
        source="MAPP_ID",
        read_only=True,
    )

    business_name = serializers.CharField(
        source="identity.MIDN_BUSINESS_NAME",
        read_only=True,
    )

    cluster_name = serializers.CharField(
        source="identity.CLUS_ID.CLUS_NAME",
        read_only=True,
    )
    cluster_icon = serializers.CharField(
        source="identity.CLUS_ID.CLUS_ICON",
        read_only=True,
    )

    category_name = serializers.CharField(
        source="identity.CTGRY_ID.CTGRY_NAME",
        read_only=True,
    )

    status = serializers.CharField(
        source="MAPP_STATUS",
        read_only=True,
    )

    reviewed_at = serializers.DateTimeField(
        source="MAPP_REVIEWED_AT",
        read_only=True,
    )
    
    submitted_at = serializers.DateTimeField(
        source="MAPP_SUBMITTED_AT",
        read_only=True,
    )

    submitter = ApplicationSubmitterSerializer(
        source="USER_ID",
        read_only=True,
    )
    submission_count = serializers.IntegerField(
        source="MAPP_SUBMISSION_COUNT",
        read_only=True,
    )
  
    class Meta:
        model = MerchantApplication
        fields = (
            "id",
            "business_name",
            "cluster_name",
            "cluster_icon",
            "category_name",
            "status",
            "submission_count",
            "reviewed_at",
            "submitted_at",
            "submitter",
            "time_in_queue_business_days",
            "queue_status",
        )


class AdminMerchantApplicationDetailSerializer(
    ApplicationQueueSerializerMixin,
    serializers.ModelSerializer,
):
    """Full application serializer for administrative review."""

    id = serializers.IntegerField(
        source="MAPP_ID",
        read_only=True,
    )

    status = serializers.CharField(
        source="MAPP_STATUS",
        read_only=True,
    )

    highest_completed_step = serializers.IntegerField(
        source="MAPP_HIGHEST_COMPLETED_STEP",
        read_only=True,
    )

    submitted_at = serializers.DateTimeField(
        source="MAPP_SUBMITTED_AT",
        read_only=True,
    )

    reviewed_at = serializers.DateTimeField(
        source="MAPP_REVIEWED_AT",
        read_only=True,
    )

    latest_submission_id = serializers.SerializerMethodField()

    def get_latest_submission_id(
        self,
        application,
    ):
        """Identify the submission reviewed by final-decision callers."""
        return application.submissions.order_by(
            "-MASUB_SUBMISSION_NUMBER",
        ).values_list("pk", flat=True).first()

    submission_count = serializers.IntegerField(
        source="MAPP_SUBMISSION_COUNT",
        read_only=True,
    )

    previous_review = serializers.SerializerMethodField()

    created_at = serializers.DateTimeField(
        source="MAPP_CREATED_AT",
        read_only=True,
    )

    updated_at = serializers.DateTimeField(
        source="MAPP_UPDATED_AT",
        read_only=True,
    )

    identity = AdminApplicationIdentitySerializer(
        read_only=True,
    )

    location = ApplicationLocationReadSerializer(
        read_only=True,
    )

    operating_hours = ApplicationOperatingHoursReadSerializer(
        many=True,
        read_only=True,
    )

    photos = ApplicationPhotoSerializer(
        many=True,
        read_only=True,
    )

    documents = ApplicationDocumentSerializer(
        many=True,
        read_only=True,
    )

    submitter = ApplicationSubmitterSerializer(
        source="USER_ID",
        read_only=True,
    )

    def get_previous_review(self, application):
        """Return the most recent completed review for this application."""

        review = application.reviews.all().first()

        if review is None:
            return None

        return AdminMerchantApplicationReviewSerializer(
            review,
            context=self.context,
        ).data
    
        

    class Meta:
        model = MerchantApplication
        fields = (
            "id",
            "submitter",
            "status",
            "highest_completed_step",
            "submitted_at",
            "reviewed_at",
            "latest_submission_id",
            "submission_count",
            "time_in_queue_business_days",
            "queue_status",
            "previous_review",

            "created_at",
            "updated_at",
            "identity",
            "location",
            "operating_hours",
            "photos",
            "documents",
        )


class AdminMerchantApplicationFeedbackInputSerializer(serializers.Serializer):
    """Validates section-specific feedback submitted during application rejection."""

    section = serializers.ChoiceField(
        choices=MerchantApplicationFeedback.Section.choices,
    )

    message = serializers.CharField(
        allow_blank=False,
        trim_whitespace=True,
    )


class AdminMerchantApplicationDecisionSerializer(serializers.Serializer):
    """Validate the submission identity included in final review decisions."""

    expected_submission_id = serializers.IntegerField(
        required=False,
        min_value=1,
    )


class AdminMerchantApplicationRejectSerializer(AdminMerchantApplicationDecisionSerializer):
    """Validates administrator feedback submitted when rejecting an application."""

    feedback = AdminMerchantApplicationFeedbackInputSerializer(
        many=True,
        required=False,
        allow_empty=True,
    )
    disposition = serializers.ChoiceField(
        choices=("corrections", "duplicate"),
        default="corrections",
    )
    explanation = serializers.CharField(required=False, allow_blank=True, max_length=4000)

    def validate(
        self,
        attrs,
    ):
        """Allow feedback-free rejection only for an explicit duplicate disposition."""
        if attrs["disposition"] == "duplicate":
            if not attrs.get("explanation"):
                raise serializers.ValidationError({"explanation": "An explanation is required."})
        elif not attrs.get("feedback"):
            raise serializers.ValidationError({"feedback": "At least one feedback item is required."})
        return attrs

    def validate_feedback(self, feedback):
        sections = [item["section"] for item in feedback]

        if len(sections) != len(set(sections)):
            raise serializers.ValidationError(
                "Each application section can only have one feedback entry.",
            )

        return feedback


class AdminMerchantApplicationReviewerSerializer(serializers.ModelSerializer):
    """Read serializer for the administrator who reviewed an application."""

    name = serializers.CharField(
        source="full_name",
        read_only=True,
    )
    email = serializers.EmailField(
        source="USER_EMAIL",
        read_only=True,
    )

    class Meta:
        model = User
        fields = (
            "name",
            "email",
        )


class AdminMerchantApplicationReviewSerializer(serializers.ModelSerializer):
    """Read serializer for the previous administrative review."""

    decision = serializers.CharField(
        source="MAREV_DECISION",
        read_only=True,
    )
    reviewed_at = serializers.DateTimeField(
        source="MAREV_REVIEWED_AT",
        read_only=True,
    )
    reviewer = AdminMerchantApplicationReviewerSerializer(
        source="USER_ID",
        read_only=True,
    )
    feedback = MerchantApplicationFeedbackSerializer(
        many=True,
        read_only=True,
    )
    changed_sections = serializers.SerializerMethodField()

    class Meta:
        model = MerchantApplicationReview
        fields = (
            "decision",
            "reviewed_at",
            "reviewer",
            "feedback",
            "changed_sections",
        )

    def get_changed_sections(self, obj):
        """Use the same content comparison as merchant feedback and submission."""
        return ApplicationService.get_changed_sections(
            obj,
            fingerprint_cache=self.context.setdefault("_merchant_section_fingerprints", {}),
        )



class AdminMerchantApplicationStatisticsSerializer(serializers.Serializer):
    pending_review = serializers.IntegerField()
    approaching_sla = serializers.IntegerField()
    overdue = serializers.IntegerField()
    oldest_pending_business_days = serializers.IntegerField(
        allow_null=True,
    )
    approved = serializers.IntegerField()
    rejected = serializers.IntegerField()
    total_applications = serializers.IntegerField()
    review_sla_business_days = serializers.IntegerField()
    review_sla_approaching_business_days = serializers.IntegerField()
