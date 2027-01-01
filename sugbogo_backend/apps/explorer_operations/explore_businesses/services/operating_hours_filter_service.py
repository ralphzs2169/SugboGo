from datetime import time
from zoneinfo import ZoneInfo

from django.db.models import (
    Case,
    Exists,
    F,
    IntegerField,
    OuterRef,
    Q,
    Subquery,
    TimeField,
    Value,
    When,
)
from django.db.models.functions import Coalesce
from django.utils import timezone

from apps.business.models import BusinessOperatingHours


def apply_open_now_filter(
    queryset,
    at=None,
):
    """Keep businesses whose stored weekly hours cover the current Cebu time."""
    local_now = timezone.localtime(
        at or timezone.now(),
        ZoneInfo("Asia/Manila"),
    )
    days = BusinessOperatingHours.Day.values
    today = days[local_now.weekday()]
    yesterday = days[(local_now.weekday() - 1) % 7]
    current_time = local_now.time()

    # An overnight shift belongs to its opening day, including Sunday -> Monday.
    today_hours = Q(
        BOHR_DAY=today,
    ) & (
        Q(
            BOHR_IS_24_HOURS=True,
        )
        | Q(
            BOHR_OPEN_TIME__lt=F("BOHR_CLOSE_TIME"),
            BOHR_OPEN_TIME__lte=current_time,
            BOHR_CLOSE_TIME__gt=current_time,
        )
        | Q(
            BOHR_OPEN_TIME__gt=F("BOHR_CLOSE_TIME"),
            BOHR_OPEN_TIME__lte=current_time,
        )
    )
    previous_overnight = Q(
        BOHR_DAY=yesterday,
        BOHR_IS_24_HOURS=False,
        BOHR_OPEN_TIME__gt=F("BOHR_CLOSE_TIME"),
        BOHR_CLOSE_TIME__gt=current_time,
    )
    open_schedule = BusinessOperatingHours.objects.filter(
        today_hours | previous_overnight,
        BUSN_ID=OuterRef("BUSN_ID"),
        BOHR_IS_OPEN=True,
    )

    # Missing/incomplete ordinary schedules never assert that a business is open.
    return queryset.annotate(
        map_is_open_now=Exists(
            open_schedule,
        ),
    ).filter(
        map_is_open_now=True,
    )


def apply_next_opening_filter(
    queryset,
    at=None,
):
    """Keep businesses whose stored weekly hours open later today or tomorrow in Cebu.

    Annotates `next_opening_day` (0 for today, 1 for tomorrow) and
    `next_opening_time`. Callers exclude places that are already open.
    """
    local_now = timezone.localtime(
        at or timezone.now(),
        ZoneInfo("Asia/Manila"),
    )
    days = BusinessOperatingHours.Day.values
    today = days[local_now.weekday()]
    tomorrow = days[(local_now.weekday() + 1) % 7]

    # Equal or missing times never describe a usable shift, as with open-now checks.
    shifts = BusinessOperatingHours.objects.filter(
        BUSN_ID=OuterRef("BUSN_ID"),
        BOHR_IS_OPEN=True,
        BOHR_IS_24_HOURS=False,
        BOHR_OPEN_TIME__isnull=False,
        BOHR_CLOSE_TIME__isnull=False,
    ).exclude(
        BOHR_OPEN_TIME=F("BOHR_CLOSE_TIME"),
    )
    all_day_tomorrow = BusinessOperatingHours.objects.filter(
        BUSN_ID=OuterRef("BUSN_ID"),
        BOHR_DAY=tomorrow,
        BOHR_IS_OPEN=True,
        BOHR_IS_24_HOURS=True,
    )

    return (
        queryset.annotate(
            opens_later_today=Subquery(
                shifts.filter(
                    BOHR_DAY=today,
                    BOHR_OPEN_TIME__gt=local_now.time(),
                ).values("BOHR_OPEN_TIME")[:1],
            ),
            opens_tomorrow=Case(
                When(
                    Exists(all_day_tomorrow),
                    then=Value(
                        time(0),
                        output_field=TimeField(),
                    ),
                ),
                default=Subquery(
                    shifts.filter(
                        BOHR_DAY=tomorrow,
                    ).values("BOHR_OPEN_TIME")[:1],
                ),
                output_field=TimeField(),
            ),
        )
        .annotate(
            next_opening_time=Coalesce(
                "opens_later_today",
                "opens_tomorrow",
            ),
            next_opening_day=Case(
                When(
                    opens_later_today__isnull=False,
                    then=Value(0),
                ),
                default=Value(1),
                output_field=IntegerField(),
            ),
        )
        .filter(
            next_opening_time__isnull=False,
        )
    )
