"""Verify that graph schema migrations preserve existing transit records."""

from django.contrib.gis.geos import LineString, Point
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase


class TransferGraphMigrationTests(TransactionTestCase):
    """Apply and reverse the graph schema around a populated transit network."""

    def test_additive_schema_preserves_routes_and_leaves_graph_inactive(self):
        before = [("transit", "0002_delete_transit_transfer")]
        after = [("transit", "0007_verify_mixed_graph_memberships")]
        executor = MigrationExecutor(connection)
        self.addCleanup(lambda: MigrationExecutor(connection).migrate(after))
        executor.migrate(before)
        previous = executor.loader.project_state(before).apps
        Route = previous.get_model("transit", "JeepneyRoute")
        Variant = previous.get_model("transit", "JeepneyRouteVariant")
        Stop = previous.get_model("transit", "TransitPoint")
        Membership = previous.get_model("transit", "RouteTransitPoint")

        route = Route.objects.create(JRT_CODE="MIGRATED")
        origin = Stop.objects.create(
            TRPT_NAME="Origin",
            TRPT_POINT=Point(123.90, 10.31, srid=4326),
        )
        destination = Stop.objects.create(
            TRPT_NAME="Destination",
            TRPT_POINT=Point(123.95, 10.34, srid=4326),
        )
        geometry = LineString(origin.TRPT_POINT.coords, destination.TRPT_POINT.coords, srid=4326)
        variant = Variant.objects.create(
            JRT_ID=route,
            JRV_ORIGIN_ID=origin,
            JRV_DESTINATION_ID=destination,
            JRV_GEOMETRY=geometry,
        )
        membership = Membership.objects.create(JRV_ID=variant, TRPT_ID=origin, RVTP_SEQUENCE=1)

        executor = MigrationExecutor(connection)
        executor.migrate(after)
        current = executor.loader.project_state(after).apps
        self.assertFalse(current.get_model("transit", "TransferGraphActiveRevision").objects.exists())
        self.assertFalse(current.get_model("transit", "TransferGraphRevision").objects.exists())
        current_variant = current.get_model("transit", "JeepneyRouteVariant").objects.get(pk=variant.pk)
        self.assertEqual(current_variant.JRV_GEOMETRY.hexewkb, geometry.hexewkb)
        self.assertEqual(current_variant.JRT_ID.JRT_CODE, "MIGRATED")
        current_membership = current.get_model("transit", "RouteTransitPoint").objects.get(pk=membership.pk)
        self.assertEqual(current_membership.TRPT_ID_id, origin.pk)

        MigrationExecutor(connection).migrate(before)
        self.assertTrue(Variant.objects.filter(pk=variant.pk).exists())
        self.assertTrue(Membership.objects.filter(pk=membership.pk).exists())
