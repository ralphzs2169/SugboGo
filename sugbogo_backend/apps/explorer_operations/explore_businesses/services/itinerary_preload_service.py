"""Load the data for jeepney searches when a server starts, so that the first passenger does not wait."""

import logging
from threading import Thread

from django.conf import settings
from django.db import connection

from apps.explorer_operations.explore_businesses.services.experimental_connection_graph_service import (
    experimental_connection_index,
)
from apps.transit.models import JeepneyRouteVariant
from apps.transit.services.place_name_service import place_indexes, ride_landmark_places
from apps.transit.services.prepared_route_service import prepared_route, usable_route_geometries
from apps.transit.services.walking_network_service import walking_network

logger = logging.getLogger(__name__)


def _prepare_routes():
    """Prepare the current routes and open the transfer graph that covers them."""
    rows = list(JeepneyRouteVariant.objects.values_list("pk", "JRV_GEOMETRY", "JRT_ID__JRT_CODE"))
    valid = {
        variant_id: geometry
        for variant_id, geometry, _ in rows
        if geometry is not None and prepared_route(geometry).is_valid_path
    }
    routes = usable_route_geometries(valid)
    for geometry in routes.values():
        prepared_route(geometry).prepare_measurements()
    experimental_connection_index(
        route_geometries=routes,
        route_codes={variant_id: code for variant_id, _, code in rows if variant_id in routes},
    )


def preload_itinerary_data():
    """Load each part separately. A missing part is logged and does not stop the server or the others."""
    try:
        for load in (walking_network, place_indexes, ride_landmark_places, _prepare_routes):
            try:
                load()
            except Exception:
                # A search reports its own error if the data is still unavailable then.
                logger.warning("Itinerary data was not loaded at startup.", exc_info=True)
    finally:
        # This thread's database connection is not reused by requests.
        connection.close()


def start_itinerary_preload():
    """Load the data beside the server, so that it can already answer requests."""
    if not settings.EXPERIMENTAL_ITINERARIES_ENABLED:
        return None
    thread = Thread(target=preload_itinerary_data, name="itinerary-preload", daemon=True)
    thread.start()
    return thread
