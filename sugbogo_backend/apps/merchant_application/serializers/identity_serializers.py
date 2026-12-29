from rest_framework import serializers

from apps.business.models import Category, Cluster, SpecialtyTag
from apps.business.services.business_email_verification_service import (
    BusinessEmailVerificationService,
)
from apps.merchant_application.models import MerchantApplicationIdentity
from apps.merchant_application.services.application_service import ApplicationService


class ApplicationIdentitySerializer(serializers.ModelSerializer):
    """Handles Step 1 business identity validation and serialization."""

    business_name = serializers.CharField(
        source="MIDN_BUSINESS_NAME",
        min_length=2,
        error_messages={
            "blank": "Business name is required.",
            "required": "Business name is required.",
            "min_length": "Business name must be at least 2 characters.",
        },
    )
    business_description = serializers.CharField(
        source="MIDN_BUSINESS_DESCRIPTION",
        trim_whitespace=True,
        min_length=10,
        error_messages={
            "blank": "Business description is required.",
            "required": "Business description is required.",
            "min_length": (
                "Business description must be at least 10 characters."
            ),
        },
    )
    contact_number = serializers.RegexField(
        regex=r"^(09\d{9}|\+639\d{9})$",
        source="MIDN_CONTACT_NUMBER",
        error_messages={
            "blank": "Contact number is required.",
            "required": "Contact number is required.",
            "invalid": "Enter a valid Philippine mobile number.",
        },
    )
    business_email = serializers.EmailField(
        source="MIDN_BUSINESS_EMAIL",
        max_length=254,
        error_messages={
            "blank": "Business email is required.",
            "null": "Business email is required.",
            "required": "Business email is required.",
        },
    )
    website = serializers.URLField(
        source="MIDN_WEBSITE",
        required=False,
        allow_blank=True,
        allow_null=True,
    )
    representative_name = serializers.CharField(
        source="MIDN_REPRESENTATIVE_NAME",
        min_length=2,
        error_messages={
            "blank": "Representative name is required.",
            "required": "Representative name is required.",
            "min_length": "Representative name must be at least 2 characters.",
        },
    )
    representative_role = serializers.ChoiceField(
        source="MIDN_REPRESENTATIVE_ROLE",
        choices=MerchantApplicationIdentity.RepresentativeRole.choices,
        error_messages={
            "required": "Please select a representative role.",
            "invalid_choice": "Please select a valid representative role.",
        },
    )
    business_cluster_id = serializers.PrimaryKeyRelatedField(
        source="CLUS_ID",
        queryset=Cluster.objects.all(),
        error_messages={
            "required": "Please select a cluster.",
            "does_not_exist": "The selected cluster was not found.",
        },
    )
    business_category_id = serializers.PrimaryKeyRelatedField(
        source="CTGRY_ID",
        queryset=Category.objects.all(),
        error_messages={
            "required": "Please select a category.",
            "does_not_exist": "The selected category was not found.",
        },
    )
    specialty_tags = serializers.PrimaryKeyRelatedField(
        queryset=SpecialtyTag.objects.all(),
        many=True,
        required=True,
        allow_empty=False,
        error_messages={
            "required": "Please select exactly 3 specialty tags.",
            "empty": "Please select exactly 3 specialty tags.",
        },
    )

    def validate_business_email(self, value):
        """Save the address in the same form that receives the code."""
        return BusinessEmailVerificationService.normalize(value)

    def validate_specialty_tags(self, value):
        """Require three distinct specialty tags before saving identity."""
        if len(value) != 3 or len({tag.pk for tag in value}) != 3:
            raise serializers.ValidationError(
                "Please select exactly 3 specialty tags."
            )

        return value

    def validate(self, attrs):
        """Validate the effective category and cluster for creates and patches."""
        category = attrs.get(
            "CTGRY_ID",
            getattr(self.instance, "CTGRY_ID", None),
        )
        cluster = attrs.get(
            "CLUS_ID",
            getattr(self.instance, "CLUS_ID", None),
        )
        if category is not None and cluster is not None:
            ApplicationService.validate_category_alignment(
                category,
                cluster.pk,
            )
        return attrs

    class Meta:
        model = MerchantApplicationIdentity
        fields = (
            "business_name",
            "business_description",
            "contact_number",
            "business_email",
            "website",
            "representative_name",
            "representative_role",
            "business_cluster_id",
            "business_category_id",
            "specialty_tags",
        )


class ApplicationIdentityReadSerializer(serializers.ModelSerializer):
    """Nested, read-only view of Identity for the application detail response."""

    business_name = serializers.CharField(source="MIDN_BUSINESS_NAME", read_only=True)
    business_description = serializers.CharField(
        source="MIDN_BUSINESS_DESCRIPTION", read_only=True
    )
    contact_number = serializers.CharField(source="MIDN_CONTACT_NUMBER", read_only=True)
    business_email = serializers.CharField(source="MIDN_BUSINESS_EMAIL", read_only=True)
    business_email_verified = serializers.BooleanField(
        source="is_business_email_verified", read_only=True
    )
    website = serializers.CharField(source="MIDN_WEBSITE", read_only=True)
    representative_name = serializers.CharField(
        source="MIDN_REPRESENTATIVE_NAME", read_only=True
    )
    representative_role = serializers.CharField(
        source="MIDN_REPRESENTATIVE_ROLE", read_only=True
    )
    business_cluster_id = serializers.IntegerField(source="CLUS_ID_id", read_only=True)
    business_cluster_name = serializers.CharField(
        source="CLUS_ID.CLUS_NAME", read_only=True
    )
    business_category_id = serializers.IntegerField(source="CTGRY_ID_id", read_only=True)
    business_category_name = serializers.CharField(
        source="CTGRY_ID.CTGRY_NAME", read_only=True
    )
    specialty_tags = serializers.PrimaryKeyRelatedField(many=True, read_only=True)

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
            "business_category_id",
            "business_category_name",
            "specialty_tags",
        )

