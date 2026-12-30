from rest_framework import serializers


class BusinessEmailCodeRequestSerializer(serializers.Serializer):
    """Validate the address that should receive a code."""

    email = serializers.EmailField(max_length=254)


class BusinessEmailCodeConfirmSerializer(BusinessEmailCodeRequestSerializer):
    """Validate the address together with its 6-digit code."""

    code = serializers.RegexField(
        r"^[0-9]{6}$",
        error_messages={"invalid": "Enter the 6-digit code."},
    )
