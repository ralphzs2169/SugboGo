"""Add paid-access metadata without reshaping existing analytics status fields."""

from rest_framework import serializers

from apps.payments.models import PaymentMode, PaymentProvider

from .standard_analytics_serializers import OwnedBusinessSerializer


class MerchantPlusProductSerializer(serializers.Serializer):
    """Describe the single server-priced one-time product."""

    code = serializers.CharField()
    version = serializers.CharField()
    name = serializers.CharField()
    amount_centavos = serializers.IntegerField()
    currency = serializers.CharField()
    access_duration_days = serializers.IntegerField()
    payment_type = serializers.CharField()


class MerchantPlusAccessStatusSerializer(serializers.Serializer):
    """Expose paid and preview status with compatibility fields for older clients."""

    business = OwnedBusinessSerializer()
    effective_tier = serializers.ChoiceField(choices=("standard", "plus"))
    has_plus_access = serializers.BooleanField()
    access_source = serializers.ChoiceField(
        choices=(
            "none",
            "preview",
            "paymongo_test",
            "paymongo_live",
            "maya_test",
            "maya_live",
        ),
    )
    enforcement_enabled = serializers.BooleanField()
    is_simulation = serializers.BooleanField()
    activated_at = serializers.DateTimeField(allow_null=True)
    # Older mobile clients may still expect these inert demo fields.
    stored_demo_state = serializers.ChoiceField(choices=("not_created",))
    mock_enabled = serializers.BooleanField()
    reset_at = serializers.DateTimeField(allow_null=True)
    updated_at = serializers.DateTimeField(allow_null=True)
    payment_mode = serializers.ChoiceField(choices=PaymentMode.values)
    checkout_enabled = serializers.BooleanField()
    checkout_can_resume = serializers.BooleanField()
    checkout_retry_reference = serializers.UUIDField(allow_null=True)
    checkout_start_over_reference = serializers.UUIDField(allow_null=True)
    product = MerchantPlusProductSerializer()
    entitlement_starts_at = serializers.DateTimeField(allow_null=True)
    entitlement_expires_at = serializers.DateTimeField(allow_null=True)
    paid_payment_id = serializers.IntegerField(allow_null=True)
    paid_payment_reference = serializers.UUIDField(allow_null=True)
    unresolved_payment_id = serializers.IntegerField(allow_null=True)
    unresolved_payment_reference = serializers.UUIDField(allow_null=True)
    unresolved_payment_provider = serializers.ChoiceField(
        choices=PaymentProvider.values,
        allow_null=True,
    )
    unresolved_payment_mode = serializers.ChoiceField(
        choices=PaymentMode.values,
        allow_null=True,
    )
    unresolved_payment_status = serializers.CharField(allow_null=True)
    unresolved_fulfilment_status = serializers.CharField(allow_null=True)
    unresolved_checkout_status = serializers.CharField(allow_null=True)
    checkout_outcome = serializers.ChoiceField(
        choices=("pending", "cancelled", "failed", "expired", "unknown"),
        allow_null=True,
    )
    purchase_eligible = serializers.BooleanField()
    purchase_ineligibility_reason = serializers.CharField(allow_null=True)
