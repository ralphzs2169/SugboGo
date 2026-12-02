from rest_framework import status
from rest_framework.views import APIView

from apps.admin_operations.transit_management.serializers.jeepney_route_serializers import (
    JeepneyRouteDetailSerializer,
    JeepneyRouteSerializer,
    JeepneyRouteWriteSerializer,
)
from apps.admin_operations.transit_management.services.jeepney_route_service import (
    JeepneyRouteService,
)
from apps.admin_operations.transit_management.views import ADMIN_PERMISSIONS
from apps.admin_operations.transit_management.views.transit_publication_views import admin_transit_mutation
from core.pagination import StandardPagination
from core.responses import success_response


class JeepneyRouteListView(APIView):
    """Handle administrator route listing and creation."""

    permission_classes = ADMIN_PERMISSIONS

    def get(self, request):
        """Retrieve a paginated list of jeepney routes."""

        routes = JeepneyRouteService.list_routes(
            search=request.query_params.get("search"),
            ordering=request.query_params.get("ordering"),
        )

        paginator = StandardPagination()
        page = paginator.paginate_queryset(
            routes,
            request,
        )

        serializer = JeepneyRouteSerializer(
            page,
            many=True,
        )

        return paginator.get_paginated_response(
            serializer.data,
        )

    @admin_transit_mutation
    def post(
        self,
        request,
        *,
        publication=None,
    ):
        """Create a jeepney route."""

        serializer = JeepneyRouteWriteSerializer(
            data=request.data,
        )
        serializer.is_valid(
            raise_exception=True,
        )

        route = JeepneyRouteService.create_route(
            serializer.validated_data,
            publication=publication,
        )
        if publication is not None:
            return route
        route = JeepneyRouteService.get_route(
            route.JRT_ID,
        )

        return success_response(
            data=JeepneyRouteDetailSerializer(route).data,
            message="Jeepney route created successfully.",
            status_code=status.HTTP_201_CREATED,
        )


class JeepneyRouteDetailView(APIView):
    """Handle administrator route retrieval, updates, and empty-route deletion."""

    permission_classes = ADMIN_PERMISSIONS

    def get(self, request, route_id):
        """Retrieve a jeepney route and its variants."""

        route = JeepneyRouteService.get_route(
            route_id,
        )

        data = JeepneyRouteDetailSerializer(route).data
        data["deletion"] = JeepneyRouteService.get_deletion_details(route.variant_count)
        return success_response(
            data=data,
            message="Jeepney route retrieved successfully.",
        )

    @admin_transit_mutation
    def delete(
        self,
        request,
        route_id,
        *,
        publication=None,
    ):
        """Delete an empty route with the existing administrator permissions."""
        result = JeepneyRouteService.delete_route(
            route_id,
            publication=publication,
        )
        if publication is not None:
            return result
        return success_response(message="Jeepney route deleted successfully.")

    def put(self, request, route_id):
        """Fully update a jeepney route."""

        return self._update(
            request,
            route_id,
            partial=False,
        )

    def patch(self, request, route_id):
        """Partially update a jeepney route."""

        return self._update(
            request,
            route_id,
            partial=True,
        )

    @admin_transit_mutation
    def _update(
        self,
        request,
        route_id,
        partial,
        *,
        publication=None,
    ):
        """Validate and persist a route update."""

        route = JeepneyRouteService.get_route(
            route_id,
        )

        serializer = JeepneyRouteWriteSerializer(
            route,
            data=request.data,
            partial=partial,
        )
        serializer.is_valid(
            raise_exception=True,
        )

        result = JeepneyRouteService.update_route(
            route_id,
            serializer.validated_data,
            publication=publication,
        )
        if publication is not None:
            return result
        route = JeepneyRouteService.get_route(
            route_id,
        )

        return success_response(
            data=JeepneyRouteDetailSerializer(route).data,
            message="Jeepney route updated successfully.",
        )
