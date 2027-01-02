"""Describe the Repeated concerns request and response."""

from rest_framework import serializers


class RepeatedConcernQuerySerializer(serializers.Serializer):
    """Accept no options, so a client can never choose a business."""

    def validate(self, attrs):
        """Reject every query parameter instead of silently ignoring it."""
        if self.initial_data:
            raise serializers.ValidationError(
                {key: "Unsupported query parameter." for key in sorted(self.initial_data)},
            )
        return attrs


class SupportingReviewSerializer(serializers.Serializer):
    """Point to one review without its text or author."""

    review_id = serializers.IntegerField()
    created_at = serializers.DateTimeField()


class RepeatedConcernSerializer(serializers.Serializer):
    """Show one topic, its count, and the team's fixed advice."""

    topic = serializers.CharField()
    title = serializers.CharField()
    review_count = serializers.IntegerField()
    advice = serializers.CharField()
    supporting_reviews = SupportingReviewSerializer(many=True)


class RepeatedConcernPeriodSerializer(serializers.Serializer):
    """Show the Philippine dates covered by the report."""

    start_date = serializers.DateField()
    end_date = serializers.DateField()


class RepeatedConcernReportSerializer(serializers.Serializer):
    """Keep the same fields in every state."""

    state = serializers.CharField()
    period = RepeatedConcernPeriodSerializer()
    updated_at = serializers.DateTimeField(allow_null=True)
    eligible_review_count = serializers.IntegerField(allow_null=True)
    checked_review_count = serializers.IntegerField(allow_null=True)
    minimum_reviews = serializers.IntegerField()
    concerns = RepeatedConcernSerializer(many=True)
