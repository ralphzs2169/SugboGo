"""Strict checkout input and safe Merchant-owned checkout presentation."""

from rest_framework import serializers


class EmptyPlusInputSerializer(serializers.Serializer):
    """Accept no client ownership, entitlement, payment, or policy overrides."""

    def validate(self, attrs):
        """Reject fields that the declared API does not accept."""
        unknown = set(self.initial_data) - set(self.fields)
        if unknown:
            raise serializers.ValidationError({
                key: "Unsupported Merchant Plus parameter."
                for key in sorted(unknown)
            })
        return attrs


class MerchantPlusCheckoutInputSerializer(EmptyPlusInputSerializer):
    """Accept only an optional reference to the attempt being retried or replaced."""

    retry_checkout_reference = serializers.UUIDField(required=False)
    start_over_checkout_reference = serializers.UUIDField(required=False)

    def validate(self, attrs):
        """Keep retrying an ended checkout separate from cancelling a pending one."""
        attrs = super().validate(attrs)
        if len(attrs) > 1:
            raise serializers.ValidationError(
                "Retry or start over from one checkout at a time.",
            )
        return attrs

    def to_internal_value(
        self,
        data,
    ):
        """Reject JSON arrays, null, and all unsupported input fields."""
        if not isinstance(data, dict):
            raise serializers.ValidationError({
                "non_field_errors": ["A JSON object is required."],
            })
        return super().to_internal_value(data)


class CheckoutProductSerializer(serializers.Serializer):
    """Identify the fixed server-controlled product."""

    code = serializers.CharField()
    name = serializers.CharField()


class MerchantPlusCheckoutSerializer(serializers.Serializer):
    """Expose checkout instructions without provider payloads or financial mutations."""

    payment_id = serializers.IntegerField()
    payment_reference = serializers.UUIDField()
    product = CheckoutProductSerializer()
    amount_centavos = serializers.IntegerField()
    currency = serializers.CharField()
    provider = serializers.CharField()
    mode = serializers.CharField()
    payment_status = serializers.CharField()
    fulfilment_status = serializers.CharField()
    checkout_status = serializers.CharField(allow_null=True)
    checkout_session_id = serializers.CharField(allow_null=True)
    checkout_url = serializers.CharField(allow_null=True)
    next_action = serializers.CharField()
    status_check_after_seconds = serializers.IntegerField(allow_null=True)
