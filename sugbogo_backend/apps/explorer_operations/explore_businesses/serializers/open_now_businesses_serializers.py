from math import isfinite

from rest_framework import serializers

from .business_map_serializers import ExploreCoordinatesQuerySerializer
from .explore_business_serializer import ExploreBusinessSerializer


class OpenNowBusinessesQuerySerializer(ExploreCoordinatesQuerySerializer):
    """Validate finite device coordinates for the nearby open-business preview."""

    # Opt-in: installed app versions label every returned place as open now.
    include_fallback = serializers.BooleanField(
        default=False,
    )

    def validate(
        self,
        attrs,
    ):
        """Reject non-finite coordinates before constructing a geographic point."""
        for field_name in ("latitude", "longitude"):
            if not isfinite(attrs[field_name]):
                raise serializers.ValidationError(
                    {
                        field_name: "Enter a finite geographic coordinate.",
                    },
                )

        return attrs


class OpenNowPreviewBusinessSerializer(ExploreBusinessSerializer):
    """Add the next listed opening to places that are still closed."""

    next_opening = serializers.SerializerMethodField()

    @staticmethod
    def get_next_opening(instance):
        """Return Philippine local opening details, or null for an open place."""
        opening_time = getattr(instance, "next_opening_time", None)

        if opening_time is None:
            return None

        return {
            "day": "today" if instance.next_opening_day == 0 else "tomorrow",
            "time": opening_time.isoformat(),
        }

    class Meta(ExploreBusinessSerializer.Meta):
        fields = ExploreBusinessSerializer.Meta.fields + (
            "next_opening",
        )


class OpenNowPreviewSerializer(serializers.Serializer):
    """Name the stage that filled the preview alongside its business cards."""

    mode = serializers.CharField(
        read_only=True,
    )
    items = OpenNowPreviewBusinessSerializer(
        source="businesses",
        many=True,
        read_only=True,
    )
