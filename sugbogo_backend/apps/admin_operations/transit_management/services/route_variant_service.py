from django.db import transaction
from django.db.models import Prefetch
from rest_framework.exceptions import NotFound, ValidationError

from apps.admin_operations.transit_management.services.transit_publication_service import require_publication_context

from apps.transit.models import (
    JeepneyRoute,
    JeepneyRouteVariant,
    RouteTransitPoint,
)
from apps.transit.services.configured_development_connection_graph import (
    configured_development_connection_graph,
)
from apps.transit.services.transit_spatial_validation_service import TransitSpatialValidationService


class RouteVariantService:
    """Manage directional variants and ordered route points atomically."""

    @staticmethod
    def _detail_queryset():
        """Build the optimized queryset for variant responses."""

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
        )

    @staticmethod
    def list_variants(
        route_id=None,
    ):
        """List directional variants, optionally restricted to one route."""

        queryset = RouteVariantService._detail_queryset()

        if route_id:
            queryset = queryset.filter(
                JRT_ID=route_id,
            )

        return queryset.order_by(
            "JRT_ID__JRT_CODE",
            "JRV_ID",
        )

    @staticmethod
    def get_variant(
        variant_id: int,
    ) -> JeepneyRouteVariant:
        """Retrieve a directional variant with ordered points."""

        try:
            return (
                RouteVariantService
                ._detail_queryset()
                .get(
                    JRV_ID=variant_id,
                )
            )
        except JeepneyRouteVariant.DoesNotExist:
            raise NotFound(
                "The jeepney route variant could not be found.",
            )

    @staticmethod
    def _graph_deletion_blocker(variant):
        """Protect the last exact managed match for a configured graph direction."""
        try:
            graph = configured_development_connection_graph()
            if graph is None:
                return None
            graph_identities = graph.variant_identities().values()
        except (OSError, ValueError, KeyError, TypeError):
            return (
                "The enabled transfer graph could not be verified. "
                "Restore the configured graph or disable indexed mode before deleting this direction."
            )

        geometry = variant.JRV_GEOMETRY.hexewkb.decode()
        if (variant.JRT_ID.JRT_CODE, geometry) not in graph_identities:
            return None

        other_geometries = (
            JeepneyRouteVariant.objects.filter(JRT_ID_id=variant.JRT_ID_id)
            .exclude(pk=variant.pk)
            .values_list("JRV_GEOMETRY", flat=True)
        )
        if any(other.hexewkb.decode() == geometry for other in other_geometries):
            return None

        return (
            "This direction is required by the enabled transfer graph. "
            "Use a compatible graph revision or disable indexed mode before deleting it."
        )

    @staticmethod
    def get_deletion_details(variant):
        """Describe the memberships affected and any graph compatibility blocker."""
        reason = RouteVariantService._graph_deletion_blocker(variant)
        return {
            "can_delete": reason is None,
            "reason": reason,
            "membership_count": variant.route_transit_points.count(),
        }

    @staticmethod
    @transaction.atomic
    def delete_variant(
        variant_id,
        *,
        publication=None,
    ):
        """Delete a direction and its memberships while preserving transit points."""
        require_publication_context(publication)
        TransitSpatialValidationService.lock_network()
        try:
            variant = (
                JeepneyRouteVariant.objects
                .select_related("JRT_ID")
                .select_for_update()
                .get(pk=variant_id)
            )
        except JeepneyRouteVariant.DoesNotExist:
            raise NotFound("The jeepney route variant could not be found.")

        deletion = RouteVariantService.get_deletion_details(variant)
        if not deletion["can_delete"]:
            error = ValidationError({"non_field_errors": [deletion["reason"]]})
            error.detail["deletion"] = deletion
            raise error

        if publication is not None:
            return publication.stage("directions", {"id": variant.pk, "delete": True})
        variant.delete()

    @staticmethod
    def _stage_variant(
        publication,
        variant_id,
        route,
        geometry,
        transit_points,
    ):
        """Stage the resolved path and ordered stop IDs without modifying live rows."""
        return publication.stage("directions", {
            "id": variant_id,
            "route_id": route.pk,
            "geometry": geometry.hexewkb.decode(),
            "point_ids": [
                point.pk
                for point in transit_points
            ],
        })

    @staticmethod
    def _build_geometry(
        coordinates,
    ):
        """Convert frontend coordinates into a WGS 84 LineString."""

        return TransitSpatialValidationService.build_geometry(coordinates)

    @staticmethod
    def _validate_ordered_points(
        origin,
        destination,
        transit_points,
    ):
        """Validate the authoritative ordered point sequence."""

        if len(transit_points) < 2:
            raise ValidationError(
                {
                    "transit_point_ids": (
                        "At least two Transit Points are required."
                    ),
                },
            )

        transit_point_ids = [
            transit_point.TRPT_ID
            for transit_point in transit_points
        ]

        if len(transit_point_ids) != len(set(transit_point_ids)):
            raise ValidationError(
                {
                    "transit_point_ids": (
                        "Transit Points cannot be duplicated within a route variant."
                    ),
                },
            )

        if transit_points[0].TRPT_ID != origin.TRPT_ID:
            raise ValidationError(
                {
                    "transit_point_ids": (
                        "The first Transit Point must match the origin."
                    ),
                },
            )

        if transit_points[-1].TRPT_ID != destination.TRPT_ID:
            raise ValidationError(
                {
                    "transit_point_ids": (
                        "The last Transit Point must match the destination."
                    ),
                },
            )

    @staticmethod
    def _validate_direction(
        route,
        origin,
        destination,
        variant_id=None,
    ):
        """Recheck the parent route and direction uniqueness inside the write lock."""
        if not JeepneyRoute.objects.filter(pk=route.pk).exists():
            raise ValidationError({
                "route_id": "The selected route no longer exists. Reload the route list.",
            })

        queryset = JeepneyRouteVariant.objects.filter(
            JRT_ID=route, JRV_ORIGIN_ID=origin, JRV_DESTINATION_ID=destination,
        )
        if variant_id is not None:
            queryset = queryset.exclude(pk=variant_id)
        if queryset.exists():
            raise ValidationError({"non_field_errors": "This route direction already exists."})

    @staticmethod
    def _replace_ordered_points(
        variant,
        transit_points,
    ):
        """Replace a variant's ordered Transit Points within its transaction."""

        variant.route_transit_points.all().delete()

        RouteTransitPoint.objects.bulk_create(
            [
                RouteTransitPoint(
                    JRV_ID=variant,
                    TRPT_ID=transit_point,
                    RVTP_SEQUENCE=sequence,
                )
                for sequence, transit_point in enumerate(
                    transit_points,
                    start=1,
                )
            ],
        )

    @staticmethod
    @transaction.atomic
    def create_variant(
        validated_data,
        *,
        publication=None,
    ):
        """Create a directional variant and ordered points atomically."""

        require_publication_context(publication)
        validated_data = validated_data.copy()
        TransitSpatialValidationService.lock_network()
        coordinates = validated_data.pop("geometry")
        transit_points = TransitSpatialValidationService.fresh_points(
            validated_data.pop("ordered_transit_points"),
        )
        origin, destination = TransitSpatialValidationService.fresh_points([
            validated_data["JRV_ORIGIN_ID"], validated_data["JRV_DESTINATION_ID"],
        ])
        validated_data["JRV_ORIGIN_ID"] = origin
        validated_data["JRV_DESTINATION_ID"] = destination

        RouteVariantService._validate_ordered_points(
            validated_data["JRV_ORIGIN_ID"],
            validated_data["JRV_DESTINATION_ID"],
            transit_points,
        )

        geometry = RouteVariantService._build_geometry(coordinates)
        TransitSpatialValidationService.validate_variant(geometry, transit_points)
        RouteVariantService._validate_direction(validated_data["JRT_ID"], origin, destination)
        if publication is not None:
            return RouteVariantService._stage_variant(
                publication, "new-direction", validated_data["JRT_ID"], geometry, transit_points,
            )
        variant = JeepneyRouteVariant.objects.create(
            JRV_GEOMETRY=geometry,
            **validated_data,
        )

        RouteVariantService._replace_ordered_points(
            variant,
            transit_points,
        )

        return RouteVariantService.get_variant(
            variant.JRV_ID,
        )

    @staticmethod
    @transaction.atomic
    def update_variant(
        variant_id: int,
        validated_data,
        *,
        publication=None,
    ):
        """Update a directional variant and replace ordered points atomically."""

        require_publication_context(publication)
        TransitSpatialValidationService.lock_network()
        try:
            variant = (
                JeepneyRouteVariant.objects
                .select_for_update()
                .get(
                    JRV_ID=variant_id,
                )
            )
        except JeepneyRouteVariant.DoesNotExist:
            raise NotFound(
                "The jeepney route variant could not be found.",
            )

        validated_data = validated_data.copy()
        coordinates = validated_data.pop(
            "geometry",
            None,
        )
        transit_points = validated_data.pop(
            "ordered_transit_points",
            None,
        )

        origin = validated_data.get(
            "JRV_ORIGIN_ID",
            variant.JRV_ORIGIN_ID,
        )
        destination = validated_data.get(
            "JRV_DESTINATION_ID",
            variant.JRV_DESTINATION_ID,
        )

        if transit_points is None:
            transit_points = [
                route_point.TRPT_ID
                for route_point in (
                    variant.route_transit_points
                    .select_related(
                        "TRPT_ID",
                    )
                    .order_by(
                        "RVTP_SEQUENCE",
                    )
                )
            ]
            replace_transit_points = False
        else:
            replace_transit_points = True

        transit_points = TransitSpatialValidationService.fresh_points(transit_points)
        origin, destination = TransitSpatialValidationService.fresh_points([origin, destination])
        RouteVariantService._validate_ordered_points(
            origin,
            destination,
            transit_points,
        )

        geometry = (
            RouteVariantService._build_geometry(coordinates)
            if coordinates is not None else variant.JRV_GEOMETRY
        )
        TransitSpatialValidationService.validate_variant(geometry, transit_points)
        route = validated_data.get("JRT_ID", variant.JRT_ID)
        RouteVariantService._validate_direction(route, origin, destination, variant.pk)
        if publication is not None:
            return RouteVariantService._stage_variant(
                publication, variant.pk, route, geometry, transit_points,
            )
        update_fields = []

        for field_name, value in validated_data.items():
            setattr(
                variant,
                field_name,
                value,
            )
            update_fields.append(field_name)

        if coordinates is not None:
            variant.JRV_GEOMETRY = geometry
            update_fields.append("JRV_GEOMETRY")

        if update_fields:
            update_fields.append("JRV_UPDATED_AT")
            variant.save(
                update_fields=update_fields,
            )

        if replace_transit_points:
            RouteVariantService._replace_ordered_points(
                variant,
                transit_points,
            )

        return RouteVariantService.get_variant(
            variant.JRV_ID,
        )
