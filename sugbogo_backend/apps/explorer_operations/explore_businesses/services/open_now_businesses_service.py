from dataclasses import dataclass
from decimal import Decimal

from django.contrib.gis.db.models.functions import Distance
from django.contrib.gis.geos import Point
from django.contrib.gis.measure import D
from django.db.models import Case, DecimalField, F, IntegerField, Value, When
from django.utils import timezone

from .new_businesses_service import NewBusinessesService
from .operating_hours_filter_service import (
    apply_next_opening_filter,
    apply_open_now_filter,
)


@dataclass(frozen=True)
class OpenNowPreview:
    """Describe which stage filled the preview so clients never mislabel closed places."""

    mode: str
    businesses: list


class OpenNowBusinessesService:
    """Select a bounded nearby preview using listed hours and measured visibility."""

    RADIUS_KM = 3
    FALLBACK_RADIUS_KM = 15
    PREVIEW_LIMIT = 6
    NEUTRAL_VISIBILITY_GAP = Decimal("0.50000")

    OPEN_NEARBY = "open_nearby"
    OPEN_FARTHER = "open_farther"
    OPENING_SOON = "opening_soon"

    @staticmethod
    def get_preview(
        user,
        latitude,
        longitude,
        at=None,
    ):
        """Fall back from open nearby, to open farther away, to places opening next."""
        # Every stage must judge the same instant, even across an opening boundary.
        at = at or timezone.now()
        stages = (
            (
                OpenNowBusinessesService.OPEN_NEARBY,
                OpenNowBusinessesService.list_open_now_businesses,
            ),
            (
                OpenNowBusinessesService.OPEN_FARTHER,
                OpenNowBusinessesService.list_open_farther_businesses,
            ),
            (
                OpenNowBusinessesService.OPENING_SOON,
                OpenNowBusinessesService.list_opening_soon_businesses,
            ),
        )

        for mode, list_businesses in stages:
            businesses = list(
                list_businesses(
                    user=user,
                    latitude=latitude,
                    longitude=longitude,
                    at=at,
                ),
            )

            if businesses:
                return OpenNowPreview(
                    mode=mode,
                    businesses=businesses,
                )

        return OpenNowPreview(
            mode=OpenNowBusinessesService.OPEN_NEARBY,
            businesses=[],
        )

    @staticmethod
    def list_open_now_businesses(
        user,
        latitude,
        longitude,
        at=None,
    ):
        """Rank all eligible businesses before selecting the six-place preview."""
        return OpenNowBusinessesService._rank_open_businesses(
            user=user,
            latitude=latitude,
            longitude=longitude,
            at=at,
            radius_km=OpenNowBusinessesService.RADIUS_KM,
            band_edges_km=(1, 2),
        )

    @staticmethod
    def list_open_farther_businesses(
        user,
        latitude,
        longitude,
        at=None,
    ):
        """Rank open places in the wider fallback radius using broader distance bands."""
        return OpenNowBusinessesService._rank_open_businesses(
            user=user,
            latitude=latitude,
            longitude=longitude,
            at=at,
            radius_km=OpenNowBusinessesService.FALLBACK_RADIUS_KM,
            band_edges_km=(5, 10),
        )

    @staticmethod
    def list_opening_soon_businesses(
        user,
        latitude,
        longitude,
        at=None,
    ):
        """List closed places opening next, keeping the usual nearby radius first."""
        queryset = OpenNowBusinessesService._businesses_within(
            user=user,
            latitude=latitude,
            longitude=longitude,
            radius_km=OpenNowBusinessesService.FALLBACK_RADIUS_KM,
        )
        currently_open = apply_open_now_filter(
            queryset,
            at=at,
        ).order_by().values("BUSN_ID")

        return (
            apply_next_opening_filter(
                queryset.exclude(
                    BUSN_ID__in=currently_open,
                ),
                at=at,
            )
            .annotate(
                nearby_distance_band=OpenNowBusinessesService._distance_band(
                    (OpenNowBusinessesService.RADIUS_KM,),
                ),
            )
            .order_by(
                "nearby_distance_band",
                "next_opening_day",
                "next_opening_time",
                "nearby_distance",
                "BUSN_ID",
            )[:OpenNowBusinessesService.PREVIEW_LIMIT]
        )

    @staticmethod
    def _businesses_within(
        user,
        latitude,
        longitude,
        radius_km,
    ):
        """Annotate exact distance for active businesses inside a radius."""
        user_point = Point(
            float(longitude),
            float(latitude),
            srid=4326,
        )

        return NewBusinessesService.list_new_businesses(
            user=user,
        ).filter(
            LOCT_ID__LOCT_POINT__distance_lte=(
                user_point,
                D(km=radius_km),
            ),
        ).annotate(
            nearby_distance=Distance(
                "LOCT_ID__LOCT_POINT",
                user_point,
            ),
        )

    @staticmethod
    def _distance_band(
        edges_km,
    ):
        """Group distances up to each edge, leaving the remainder in the last band."""
        return Case(
            *(
                When(
                    nearby_distance__lte=D(km=edge),
                    then=Value(band),
                )
                for band, edge in enumerate(edges_km)
            ),
            default=Value(len(edges_km)),
            output_field=IntegerField(),
        )

    @staticmethod
    def _rank_open_businesses(
        user,
        latitude,
        longitude,
        at,
        radius_km,
        band_edges_km,
    ):
        """Order open places by distance band, measured visibility gap, then distance."""
        queryset = OpenNowBusinessesService._businesses_within(
            user=user,
            latitude=latitude,
            longitude=longitude,
            radius_km=radius_km,
        )
        queryset = apply_open_now_filter(
            queryset,
            at=at,
        ).annotate(
            # Provisional records start at one without measured evidence.
            nearby_visibility_gap=Case(
                When(
                    discovery_score__DSC_IS_PROVISIONAL=False,
                    discovery_score__DSC_COMPUTED_AT__isnull=False,
                    then=F("discovery_score__DSC_V_SCORE"),
                ),
                default=Value(
                    OpenNowBusinessesService.NEUTRAL_VISIBILITY_GAP,
                ),
                output_field=DecimalField(
                    max_digits=6,
                    decimal_places=5,
                ),
            ),
            nearby_distance_band=OpenNowBusinessesService._distance_band(
                band_edges_km,
            ),
        )

        return queryset.order_by(
            "nearby_distance_band",
            "-nearby_visibility_gap",
            "nearby_distance",
            "BUSN_ID",
        )[:OpenNowBusinessesService.PREVIEW_LIMIT]
