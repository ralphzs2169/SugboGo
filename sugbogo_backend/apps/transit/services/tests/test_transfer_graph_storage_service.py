"""Verify graph storage against actual PostGIS models and integrity guards."""

from dataclasses import replace
from unittest.mock import patch

from django.contrib.gis.geos import LineString, Point
from django.db import DatabaseError, IntegrityError, connection, transaction
from django.test import TestCase
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.transit.models import JeepneyRoute, JeepneyRouteVariant, TransitPoint
from apps.transit.services.coordinate_route_matching_service import RoutePosition
from apps.transit.services.route_connection_service import RouteConnection, TransferValidationStatus
from apps.transit.services.transfer_graph_storage_service import (
    TransferGraphStorageService,
    discovery_fingerprint,
    geometry_fingerprint,
)
from apps.transit.transfer_graph_models import (
    TransferGraphActiveRevision,
    TransferGraphConnection,
    TransferGraphDirection,
    TransferGraphPairResult,
    TransferGraphRevision,
    TransferGraphRevisionPair,
    TransferGraphRouteSnapshot,
)


class TransferGraphStorageTests(TestCase):
    """Exercise revision storage independently of routing and its file reader."""

    def setUp(self):
        self.low = LineString((123.90, 10.31), (123.95, 10.34), srid=4326)
        self.high = LineString((123.947, 10.33), (123.947, 10.35), srid=4326)
        self.revision = self.make_revision()

    def make_revision(
        self,
        *,
        low_geometry=None,
        low_code="A",
        high_geometry=None,
        high_code="B",
        low_route_id=1,
    ):
        revision = TransferGraphStorageService.create_revision()
        self.add_snapshot(
            revision,
            10,
            low_code,
            self.low if low_geometry is None else low_geometry,
            route_id=low_route_id,
        )
        self.add_snapshot(
            revision,
            20,
            high_code,
            self.high if high_geometry is None else high_geometry,
        )
        return revision

    def add_snapshot(
        self,
        revision,
        variant_id,
        code,
        geometry,
        *,
        route_id=1,
    ):
        return TransferGraphStorageService.add_snapshot(
            revision_id=revision.pk,
            variant_id=variant_id,
            route_id=route_id,
            route_code=code,
            geometry=geometry,
            origin_name="Origin",
            destination_name="Destination",
        )

    def link(
        self,
        revision=None,
        *,
        first=10,
        second=20,
    ):
        if revision is None:
            revision = self.revision
        return TransferGraphStorageService.link_pair(
            revision_id=revision.pk,
            first_variant_id=first,
            second_variant_id=second,
        )

    def complete(
        self,
        membership,
        connections,
    ):
        return TransferGraphStorageService.complete_pair(
            membership_id=membership.pk,
            computation_fingerprint=membership.TGRV_ID.TGRV_DISCOVERY_FINGERPRINT,
            connections=connections,
        )

    def edge(
        self,
        *,
        reverse=False,
        alight=0.94000000000013,
        board=0.41000000000014,
    ):
        source = self.high if reverse else self.low
        target = self.low if reverse else self.high
        return RouteConnection(
            from_variant_id=20 if reverse else 10,
            to_variant_id=10 if reverse else 20,
            alighting_position=RoutePosition(source.interpolate_normalized(alight), alight),
            boarding_position=RoutePosition(target.interpolate_normalized(board), board),
            straight_line_distance_meters=9.12500000000014,
            validation_status=TransferValidationStatus.NON_WALKABLE,
        )

    def test_stores_cross_city_snapshots_and_preserves_exact_directional_edges(self):
        membership = self.link()
        first = self.edge()
        nearby = self.edge(alight=0.94000000000014)
        reverse = self.edge(reverse=True)
        result = self.complete(membership, iter((nearby, reverse, first)))

        self.assertEqual(result.TGPR_STATE, TransferGraphPairResult.State.COMPLETED)
        low = membership.TGMP_LOW
        self.assertEqual(low.TGVS_GEOMETRY.hexewkb, self.low.hexewkb)
        self.assertEqual(low.TGVS_GEOMETRY_FINGERPRINT, geometry_fingerprint(self.low, "A"))
        forward_summary = result.directions.get(TGDR_REVERSED=False)
        self.assertEqual(forward_summary.TGDR_CONNECTION_COUNT, 2)
        self.assertGreater(forward_summary.TGDR_BYTE_COUNT, 0)
        self.assertEqual(result.directions.get(TGDR_REVERSED=True).TGDR_CONNECTION_COUNT, 1)
        forward_rows = list(forward_summary.connections.order_by("TGCO_ALIGHT_FRACTION"))
        self.assertEqual(
            [row.TGCO_ALIGHT_FRACTION for row in forward_rows],
            [first.alighting_position.fraction, nearby.alighting_position.fraction],
        )
        self.assertEqual(forward_rows[0].TGCO_BOARD_FRACTION, first.boarding_position.fraction)
        self.assertEqual(forward_rows[0].TGCO_ALIGHT_POINT.hexewkb, first.alighting_position.point.hexewkb)
        self.assertEqual(forward_rows[0].TGCO_BOARD_POINT.hexewkb, first.boarding_position.point.hexewkb)
        self.assertEqual(forward_rows[0].TGCO_DISTANCE_METERS, first.straight_line_distance_meters)
        self.assertEqual(forward_rows[0].TGCO_VALIDATION_STATUS, first.validation_status)
        sealed = TransferGraphStorageService.seal_revision(self.revision.pk)
        self.assertEqual(sealed.TGRV_STATE, TransferGraphRevision.State.SEALED)
        self.assertFalse(TransferGraphActiveRevision.objects.exists())

    def test_reuse_reversed_input_and_reimport_keep_one_calculation(self):
        first = self.link()
        self.complete(first, [self.edge()])
        second_revision = self.make_revision(low_route_id=15)
        second = self.link(second_revision, first=20, second=10)
        repeat = self.link(second_revision)
        snapshot = self.add_snapshot(second_revision, 10, "A", self.low, route_id=15)

        self.assertEqual(snapshot.pk, second.TGMP_LOW_id)
        self.assertEqual(second.pk, repeat.pk)
        self.assertEqual(first.TGPR_ID_id, second.TGPR_ID_id)
        self.assertEqual(TransferGraphPairResult.objects.count(), 1)
        self.assertEqual(TransferGraphConnection.objects.count(), 1)
        TransferGraphStorageService.seal_revision(second_revision.pk)

    def test_geometry_code_and_discovery_changes_invalidate_a_pair(self):
        result_id = self.link().TGPR_ID_id
        reversed_geometry = LineString(*reversed(self.low.coords), srid=4326)
        changed_geometry = LineString((123.90, 10.31), (123.95, 10.341), srid=4326)
        for fields in (
            {"low_geometry": reversed_geometry},
            {"low_geometry": changed_geometry},
            {"low_code": "RENAMED"},
        ):
            with self.subTest(fields=fields):
                revision = self.make_revision(**fields)
                self.assertNotEqual(self.link(revision).TGPR_ID_id, result_id)
        with patch("apps.transit.services.transfer_graph_storage_service.DISCOVERY_STORAGE_VERSION", 2):
            revision = self.make_revision()
        self.assertNotEqual(self.link(revision).TGPR_ID_id, result_id)
        with patch("apps.transit.services.route_connection_service.CONNECTION_AREA_METERS", 80.0):
            self.assertNotEqual(discovery_fingerprint(), self.revision.TGRV_DISCOVERY_FINGERPRINT)

    def test_same_codes_equal_ordered_geometry_and_self_pairs_are_excluded(self):
        for revision, first, second in (
            (self.make_revision(high_code="A"), 10, 20),
            (self.make_revision(high_geometry=self.low), 10, 20),
            (self.revision, 10, 10),
        ):
            with self.subTest(revision=revision.pk, first=first, second=second):
                with self.assertRaises(ValidationError):
                    self.link(revision, first=first, second=second)
        reverse = LineString(*reversed(self.low.coords), srid=4326)
        revision = self.make_revision(high_geometry=reverse)
        self.complete(self.link(revision), [])
        TransferGraphStorageService.seal_revision(revision.pk)

    def test_database_rejects_duplicate_noncanonical_and_mismatched_pairs(self):
        membership = self.link()
        result = membership.TGPR_ID
        inputs = {
            "TGPR_LOW_VARIANT_ID": result.TGPR_LOW_VARIANT_ID,
            "TGPR_HIGH_VARIANT_ID": result.TGPR_HIGH_VARIANT_ID,
            "TGPR_LOW_FINGERPRINT": result.TGPR_LOW_FINGERPRINT,
            "TGPR_HIGH_FINGERPRINT": result.TGPR_HIGH_FINGERPRINT,
            "TGPR_DISCOVERY_FINGERPRINT": result.TGPR_DISCOVERY_FINGERPRINT,
        }
        for fields in (
            inputs,
            {**inputs, "TGPR_LOW_VARIANT_ID": 20, "TGPR_HIGH_VARIANT_ID": 10},
            {**inputs, "TGPR_HIGH_VARIANT_ID": 10},
        ):
            with self.subTest(fields=fields), self.assertRaises(IntegrityError), transaction.atomic():
                TransferGraphPairResult.objects.create(**fields)
        for low, high in (
            (membership.TGMP_LOW, membership.TGMP_HIGH),
            (membership.TGMP_HIGH, membership.TGMP_LOW),
            (membership.TGMP_LOW, self.make_revision().route_snapshots.get(TGVS_VARIANT_ID=20)),
        ):
            with self.subTest(low=low.pk, high=high.pk), self.assertRaises(IntegrityError), transaction.atomic():
                TransferGraphRevisionPair.objects.create(
                    TGRV_ID=self.revision,
                    TGPR_ID=result,
                    TGMP_LOW=low,
                    TGMP_HIGH=high,
                )

    def test_invalid_connection_rolls_back_previously_inserted_batches(self):
        membership = self.link()
        edge = self.edge()
        invalid = (
            replace(edge, from_variant_id=20, to_variant_id=20),
            replace(edge, to_variant_id=99),
            replace(edge, straight_line_distance_meters=float("nan")),
            replace(edge, alighting_position=replace(edge.alighting_position, fraction=0)),
            replace(edge, boarding_position=replace(edge.boarding_position, point=Point(0, 0, srid=4326))),
            replace(edge, boarding_position=replace(edge.boarding_position, point=Point(0, 0, srid=3857))),
        )
        with patch("apps.transit.services.transfer_graph_storage_service.CONNECTION_INSERT_BATCH_SIZE", 1):
            for link in invalid:
                with self.subTest(link=link), self.assertRaises(ValidationError):
                    self.complete(membership, (edge, link))
                self.assertFalse(TransferGraphDirection.objects.exists())
                self.assertFalse(TransferGraphConnection.objects.exists())
                membership.TGPR_ID.refresh_from_db()
                self.assertEqual(membership.TGPR_ID.TGPR_STATE, TransferGraphPairResult.State.PENDING)

    def test_connection_database_checks_reject_invalid_floats_and_duplicate_positions(self):
        result = self.link().TGPR_ID
        summary = TransferGraphDirection.objects.create(TGPR_ID=result, TGDR_REVERSED=False)
        link = self.edge()
        fields = {
            "TGDR_ID": summary,
            "TGCO_ALIGHT_FRACTION": link.alighting_position.fraction,
            "TGCO_BOARD_FRACTION": link.boarding_position.fraction,
            "TGCO_ALIGHT_POINT": link.alighting_position.point,
            "TGCO_BOARD_POINT": link.boarding_position.point,
            "TGCO_DISTANCE_METERS": 0.0,
            "TGCO_VALIDATION_STATUS": TransferValidationStatus.PROVISIONAL,
        }
        stored = TransferGraphConnection.objects.create(**fields)
        for invalid in (
            {},
            {"TGCO_ALIGHT_FRACTION": 0.0},
            {"TGCO_ALIGHT_FRACTION": float("inf")},
            {"TGCO_BOARD_FRACTION": 1.0},
            {"TGCO_BOARD_FRACTION": float("nan")},
            {"TGCO_DISTANCE_METERS": -0.01},
            {"TGCO_DISTANCE_METERS": float("inf")},
            {"TGCO_DISTANCE_METERS": float("nan")},
            {"TGCO_VALIDATION_STATUS": "unknown"},
        ):
            values = {**fields, **invalid}
            with self.subTest(invalid=invalid), self.assertRaises(IntegrityError), transaction.atomic():
                TransferGraphConnection.objects.create(**values)
        for geometry in ("SRID=3857;POINT(1 1)", "SRID=4326;LINESTRING(1 1,2 2)"):
            with self.subTest(geometry=geometry), self.assertRaises(DatabaseError), transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute(
                        'INSERT INTO "TRANSFER_GRAPH_CONNECTION" '
                        '("TGDR_ID", "TGCO_ALIGHT_FRACTION", "TGCO_BOARD_FRACTION", "TGCO_ALIGHT_POINT", '
                        ' "TGCO_BOARD_POINT", "TGCO_DISTANCE_METERS", "TGCO_VALIDATION_STATUS") '
                        "VALUES (%s, 0.6, 0.6, ST_GeomFromEWKT(%s), ST_GeomFromEWKT(%s), 0, 'provisional')",
                        [summary.pk, geometry, stored.TGCO_BOARD_POINT.ewkt],
                    )

    def test_revision_cannot_seal_on_missing_pending_processing_or_failed_pairs(self):
        with self.assertRaises(ValidationError):
            TransferGraphStorageService.seal_revision(self.revision.pk)
        with self.assertRaises(IntegrityError), transaction.atomic():
            TransferGraphRevision.objects.filter(pk=self.revision.pk).update(
                TGRV_STATE=TransferGraphRevision.State.SEALED,
                TGRV_SEALED_AT=timezone.now(),
            )
        membership = self.link()
        for state in (
            TransferGraphPairResult.State.PENDING,
            TransferGraphPairResult.State.PROCESSING,
            TransferGraphPairResult.State.FAILED,
        ):
            result = membership.TGPR_ID
            result.TGPR_STATE = state
            result.save(update_fields=["TGPR_STATE", "TGPR_UPDATED_AT"])
            with self.subTest(state=state), self.assertRaises(ValidationError):
                TransferGraphStorageService.seal_revision(self.revision.pk)
            self.assertFalse(result.directions.exists())
        with self.assertRaises(ValidationError):
            self.complete(membership, [])
        result.TGPR_STATE = TransferGraphPairResult.State.PROCESSING
        result.save(update_fields=["TGPR_STATE", "TGPR_UPDATED_AT"])
        self.complete(membership, [])
        result.refresh_from_db()
        self.assertEqual(result.TGPR_STATE, TransferGraphPairResult.State.EMPTY)
        self.assertEqual(list(result.directions.values_list("TGDR_CONNECTION_COUNT", flat=True)), [0, 0])
        TransferGraphStorageService.seal_revision(self.revision.pk)

    def test_database_rejects_inconsistent_directed_counts(self):
        result = self.link().TGPR_ID
        TransferGraphDirection.objects.create(
            TGPR_ID=result,
            TGDR_REVERSED=False,
            TGDR_CONNECTION_COUNT=1,
            TGDR_BYTE_COUNT=170,
        )
        TransferGraphDirection.objects.create(TGPR_ID=result, TGDR_REVERSED=True)
        for state in (TransferGraphPairResult.State.COMPLETED, TransferGraphPairResult.State.EMPTY):
            with self.subTest(state=state), self.assertRaises(IntegrityError), transaction.atomic():
                TransferGraphPairResult.objects.filter(pk=result.pk).update(TGPR_STATE=state)

    def test_active_pointer_is_unique_and_only_accepts_sealed_revisions(self):
        other = self.make_revision()
        with self.assertRaises(IntegrityError), transaction.atomic():
            TransferGraphActiveRevision.objects.create(TGRV_ID=other)
        self.complete(self.link(), [])
        TransferGraphStorageService.seal_revision(self.revision.pk)
        self.link(other)
        TransferGraphStorageService.seal_revision(other.pk)
        pointer = TransferGraphActiveRevision.objects.create(TGRV_ID=self.revision)
        for pk in (1, 2):
            with self.subTest(pk=pk), self.assertRaises(IntegrityError), transaction.atomic():
                TransferGraphActiveRevision.objects.create(TGAR_ID=pk, TGRV_ID=other)
        pointer.TGRV_ID = other
        pointer.save(update_fields=["TGRV_ID"])
        self.assertEqual(TransferGraphActiveRevision.objects.get().TGRV_ID, other)

    def test_finalized_rows_are_guarded_against_bulk_mutation(self):
        membership = self.link()
        result = self.complete(membership, [self.edge()])
        TransferGraphStorageService.seal_revision(self.revision.pk)
        edge = TransferGraphConnection.objects.get()
        for query, fields in (
            (TransferGraphRevision.objects.all(), {"TGRV_SEALED_AT": timezone.now()}),
            (TransferGraphRouteSnapshot.objects.all(), {"TGVS_ORIGIN_NAME": "Changed"}),
            (TransferGraphRevisionPair.objects.all(), {"TGPR_ID": result}),
            (TransferGraphPairResult.objects.all(), {"TGPR_STATE": TransferGraphPairResult.State.PENDING}),
            (TransferGraphDirection.objects.all(), {"TGDR_BYTE_COUNT": 400}),
            (TransferGraphConnection.objects.all(), {"TGCO_DISTANCE_METERS": 45.0}),
        ):
            with self.subTest(model=query.model), self.assertRaises(IntegrityError), transaction.atomic():
                query.update(**fields)
        with self.assertRaises(IntegrityError), transaction.atomic():
            edge.delete()
        with self.assertRaises(IntegrityError), transaction.atomic():
            edge.pk = None
            edge.TGCO_BOARD_FRACTION = 0.5
            TransferGraphConnection.objects.bulk_create([edge])
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.add_snapshot(self.revision, 30, "C", self.low)

    def test_editable_transit_route_rename_and_delete_preserve_graph_history(self):
        route = JeepneyRoute.objects.create(JRT_CODE="LEGACY")
        origin = TransitPoint.objects.create(TRPT_NAME="First", TRPT_POINT=self.low.interpolate_normalized(0))
        destination = TransitPoint.objects.create(TRPT_NAME="Last", TRPT_POINT=self.low.interpolate_normalized(1))
        variant = JeepneyRouteVariant.objects.create(
            JRT_ID=route,
            JRV_ORIGIN_ID=origin,
            JRV_DESTINATION_ID=destination,
            JRV_GEOMETRY=self.low,
        )
        revision = TransferGraphStorageService.create_revision()
        snapshot = self.add_snapshot(revision, variant.pk, route.JRT_CODE, self.low, route_id=route.pk)
        self.add_snapshot(revision, variant.pk + 100, "OTHER", self.high, route_id=route.pk + 100)
        membership = self.link(revision, first=variant.pk, second=variant.pk + 100)
        self.complete(membership, [])
        TransferGraphStorageService.seal_revision(revision.pk)
        route.JRT_CODE = "NEW"
        route.save(update_fields=["JRT_CODE"])
        route.delete()
        origin.delete()
        destination.delete()

        self.assertFalse(JeepneyRouteVariant.objects.filter(pk=variant.pk).exists())
        snapshot.refresh_from_db()
        self.assertEqual(snapshot.TGVS_ROUTE_CODE, "LEGACY")
        self.assertTrue(revision.pair_memberships.filter(pk=membership.pk).exists())

    def test_snapshot_requires_ordered_wgs84_geometry_and_immutable_inputs(self):
        line = LineString(*self.low.coords, srid=3857)
        with self.assertRaises(ValidationError):
            self.add_snapshot(self.revision, 30, "C", line)
        with self.assertRaises(ValidationError):
            self.add_snapshot(self.revision, 10, "DIFFERENT", self.low)

    def test_completion_rejects_a_different_discovery_fingerprint(self):
        membership = self.link()
        with self.assertRaises(ValidationError):
            TransferGraphStorageService.complete_pair(
                membership_id=membership.pk,
                computation_fingerprint="f" * 64,
                connections=(),
            )
        self.assertFalse(membership.TGPR_ID.directions.exists())
