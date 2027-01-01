"""Check that a server loads itinerary data early and still starts without it."""

from unittest.mock import patch

from django.test import SimpleTestCase, override_settings

from apps.explorer_operations.explore_businesses.services import itinerary_preload_service as service
from apps.explorer_operations.explore_businesses.services.experimental_connection_graph_service import (
    ItineraryGraphUnavailable,
)


class ItineraryPreloadTests(SimpleTestCase):
    def setUp(self):
        self.connection = self.enterContext(patch.object(service, "connection"))
        self.network = self.enterContext(patch.object(service, "walking_network"))
        self.places = self.enterContext(patch.object(service, "place_indexes"))
        self.ride_places = self.enterContext(patch.object(service, "ride_landmark_places"))
        self.routes = self.enterContext(patch.object(service, "_prepare_routes"))

    def test_missing_data_does_not_stop_the_other_parts(self):
        self.network.side_effect = FileNotFoundError("missing network")
        self.routes.side_effect = ItineraryGraphUnavailable()
        with self.assertLogs(service.logger, "WARNING") as logs:
            service.preload_itinerary_data()
        self.assertEqual(len(logs.records), 2)
        self.places.assert_called_once_with()
        self.ride_places.assert_called_once_with()
        self.routes.assert_called_once_with()
        self.connection.close.assert_called_once_with()

    @override_settings(EXPERIMENTAL_ITINERARIES_ENABLED=True)
    def test_loads_beside_the_server(self):
        thread = service.start_itinerary_preload()
        self.assertTrue(thread.daemon)
        thread.join(timeout=10)
        self.assertFalse(thread.is_alive())
        self.network.assert_called_once_with()
        self.routes.assert_called_once_with()

    @override_settings(EXPERIMENTAL_ITINERARIES_ENABLED=False)
    def test_does_nothing_when_the_feature_is_off(self):
        self.assertIsNone(service.start_itinerary_preload())
        self.network.assert_not_called()
