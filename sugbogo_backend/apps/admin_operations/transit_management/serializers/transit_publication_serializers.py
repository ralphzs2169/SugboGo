"""Expose durable publication status without disclosing staged geometry or audit secrets."""

from rest_framework import serializers

from apps.transit.transfer_graph_models import TransferGraphPublication


class TransitMutationSummarySerializer(serializers.Serializer):
    """Describe affected managed IDs for one record type."""

    upserted_ids = serializers.ListField(child=serializers.IntegerField())
    deleted_ids = serializers.ListField(child=serializers.IntegerField())


class TransitPublicationStatusSerializer(serializers.Serializer):
    """Serialize the durable job state, progress, outcome and retry eligibility."""

    id = serializers.IntegerField()
    state = serializers.ChoiceField(choices=TransferGraphPublication.State.values)
    base_revision_id = serializers.IntegerField()
    target_revision_id = serializers.IntegerField(allow_null=True)
    source = serializers.ChoiceField(choices=["admin", "approved_seed"])
    changes = serializers.DictField(child=TransitMutationSummarySerializer())
    completed_pairs = serializers.IntegerField()
    total_pairs = serializers.IntegerField()
    reused_pairs = serializers.IntegerField(allow_null=True)
    calculated_pairs = serializers.IntegerField(allow_null=True)
    submitted_at = serializers.DateTimeField()
    completed_at = serializers.DateTimeField(allow_null=True)
    failure_code = serializers.CharField(allow_null=True)
    failure = serializers.CharField(allow_null=True)
    retryable = serializers.BooleanField()
