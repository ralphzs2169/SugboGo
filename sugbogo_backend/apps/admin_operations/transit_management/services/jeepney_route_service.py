from django.db import transaction
from django.db.models import Count, Prefetch
from rest_framework.exceptions import NotFound, ValidationError

from apps.admin_operations.transit_management.services.transit_publication_service import require_publication_context

from apps.transit.models import (
    JeepneyRoute,
    JeepneyRouteVariant,
    RouteTransitPoint,
)
from apps.transit.services.transit_spatial_validation_service import (
    TransitSpatialValidationService,
)


class JeepneyRouteService:
    """Manage jeepney route codes and route detail retrieval."""

    @staticmethod
    def _variant_queryset():
        """Build the optimized variant queryset used by route details."""

        route_points = (
            RouteTransitPoint.objects
            .select_related(
                "TRPT_ID",
            )
            .order_by(
                "RVTP_SEQUENCE",
            )
        )

        return (
            JeepneyRouteVariant.objects
            .select_related(
                "JRT_ID",
                "JRV_ORIGIN_ID",
                "JRV_DESTINATION_ID",
            )
            .prefetch_related(
                Prefetch(
                    "route_transit_points",
                    queryset=route_points,
                ),
            )
            .order_by(
                "JRV_ID",
            )
        )

    @staticmethod
    def list_routes(
        search=None,
        ordering=None,
    ):
        """List jeepney routes with variant counts."""

        queryset = JeepneyRoute.objects.annotate(
            variant_count=Count(
                "variants",
            ),
        )

        if search:
            queryset = queryset.filter(
                JRT_CODE__icontains=search,
            )

        ordering_map = {
            "code": "JRT_CODE",
            "-code": "-JRT_CODE",
            "created_at": "JRT_CREATED_AT",
            "-created_at": "-JRT_CREATED_AT",
        }

        return queryset.order_by(
            ordering_map.get(
                ordering,
                "JRT_CODE",
            ),
        )

    @staticmethod
    def get_route(
        route_id: int,
    ) -> JeepneyRoute:
        """Retrieve a route with its directional variants."""

        try:
            return (
                JeepneyRoute.objects
                .annotate(
                    variant_count=Count(
                        "variants",
                    ),
                )
                .prefetch_related(
                    Prefetch(
                        "variants",
                        queryset=(
                            JeepneyRouteService
                            ._variant_queryset()
                        ),
                    ),
                )
                .get(
                    JRT_ID=route_id,
                )
            )
        except JeepneyRoute.DoesNotExist:
            raise NotFound(
                "The jeepney route could not be found.",
            )

    @staticmethod
    @transaction.atomic
    def create_route(
        validated_data,
        *,
        publication=None,
    ):
        """Create a normalized jeepney route code."""

        require_publication_context(publication)
        if publication is not None:
            return publication.stage("routes", {"id": "new-route", "code": validated_data["code"]})
        return JeepneyRoute.objects.create(
            JRT_CODE=validated_data["code"],
        )

    @staticmethod
    def get_deletion_details(variant_count):
        """Describe whether a route can be deleted without cascading to directions."""
        reason = None
        if variant_count:
            reason = "Delete all directions from this route before deleting the route."
        return {
            "can_delete": reason is None,
            "reason": reason,
            "variant_count": variant_count,
        }

    @staticmethod
    @transaction.atomic
    def delete_route(
        route_id,
        *,
        publication=None,
    ):
        """Delete an empty route after locking out concurrent direction writes."""
        require_publication_context(publication)
        TransitSpatialValidationService.lock_network()
        try:
            route = JeepneyRoute.objects.select_for_update().get(pk=route_id)
        except JeepneyRoute.DoesNotExist:
            raise NotFound("The jeepney route could not be found.")

        deletion = JeepneyRouteService.get_deletion_details(route.variants.count())
        if not deletion["can_delete"]:
            error = ValidationError({"non_field_errors": [deletion["reason"]]})
            error.detail["deletion"] = deletion
            raise error

        if publication is not None:
            return publication.stage("routes", {"id": route.pk, "delete": True})
        route.delete()

    @staticmethod
    @transaction.atomic
    def update_route(
        route_id: int,
        validated_data,
        *,
        publication=None,
    ):
        """Update a jeepney route code."""

        require_publication_context(publication)
        try:
            route = (
                JeepneyRoute.objects
                .select_for_update()
                .get(
                    JRT_ID=route_id,
                )
            )
        except JeepneyRoute.DoesNotExist:
            raise NotFound(
                "The jeepney route could not be found.",
            )

        if publication is not None:
            return publication.stage("routes", {
                "id": route.pk,
                "code": validated_data.get("code", route.JRT_CODE),
            })

        if "code" in validated_data:
            route.JRT_CODE = validated_data["code"]
            route.save(
                update_fields=[
                    "JRT_CODE",
                    "JRT_UPDATED_AT",
                ],
            )

        return route
