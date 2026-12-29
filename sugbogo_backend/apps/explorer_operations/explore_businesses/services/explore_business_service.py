from apps.business.models import (
    Business,
    BusinessLandmark,
    BusinessPocket,
    BusinessSpecialtyTag,
    BusinessVouch,
)
from apps.business.services.display_cover_photo import display_cover_photo_expression
from django.db.models import Exists, OuterRef, Prefetch
from rest_framework.exceptions import NotFound

from .published_review_count import published_review_count


class ExploreBusinessService:
    """Service class for Explorer-facing business discovery queries."""

    @staticmethod
    def get_business_detail(business_id, user):
        """Retrieve an active business and its public Explorer details."""

        user_vouch_exists = BusinessVouch.objects.filter(
            VOUCH_WITHDRAWN_AT__isnull=True,
            BUSN_ID=OuterRef("BUSN_ID"),
            USER_ID=user,
            TAG_ID=OuterRef("TAG_ID"),
        )

        user_pocket_exists = BusinessPocket.objects.filter(
            BUSN_ID=OuterRef("BUSN_ID"),
            USER_ID=user,
        )

        specialty_tags = (
            BusinessSpecialtyTag.objects
            .filter(
                BST_IS_ACTIVE=True,
            )
            .select_related(
                "TAG_ID",
            )
            .annotate(
                is_vouched=Exists(
                    user_vouch_exists,
                ),
            )
            .order_by(
                "BST_ID",
            )
        )

        try:
            return (
                Business.objects
                .select_related(
                    "CTGRY_ID",
                    "CTGRY_ID__CLUS_ID",
                    "LOCT_ID",
                    "review_summary",
                    "business_rating",
                    "review_insight_regeneration",
                )
                .annotate(
                    is_pocketed=Exists(
                        user_pocket_exists,
                    ),
                    published_review_count=published_review_count(),
                    display_cover_photo_url=display_cover_photo_expression(),
                )
                .prefetch_related(
                    Prefetch(
                        "specialty_tag_links",
                        queryset=specialty_tags,
                        to_attr="active_specialty_tag_links",
                    ),
                    Prefetch(
                        "LOCT_ID__landmarks",
                        queryset=BusinessLandmark.objects.order_by(
                            "-BLMK_IS_ARRIVAL_POINT",
                            "BLMK_ID",
                        ),
                    ),
                    "photos",
                    "operating_hours",
                )
                .get(
                    BUSN_ID=business_id,
                    BUSN_STATUS=Business.BusinessStatus.ACTIVE,
                )
            )
        except Business.DoesNotExist:
            raise NotFound(
                "The business could not be found.",
            )
