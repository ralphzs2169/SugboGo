"""Verify historical reuse, native logical bytes and mixed reader budgets against local PostGIS."""

from dataclasses import replace
from itertools import combinations
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.contrib.gis.geos import LineString, Point
from django.db import IntegrityError, connection, transaction
from django.test import TransactionTestCase, override_settings
from rest_framework.exceptions import ValidationError

from apps.transit.models import JeepneyRoute, JeepneyRouteVariant, TransitPoint
from apps.transit.services.coordinate_journey_service import (
    CoordinateJourneySearchLimits,
    CoordinateJourneySearchProgress,
    CoordinateJourneyService,
)
from apps.transit.services.development_connection_graph_index import DevelopmentConnectionGraphIndex
from apps.transit.services.development_connection_graph_service import connection_record
from apps.transit.services.incremental_transfer_graph_service import IncrementalTransferGraph
from apps.transit.services.native_transfer_graph_service import NativeTransferGraphService, build_complete_pair
from apps.transit.services.postgresql_connection_graph_reader import PostgreSQLConnectionGraphReader
from apps.transit.services.route_connection_pair_builder import build_route_connection_pair
from apps.transit.services.tests.test_development_connection_graph_index import write_fixture
from apps.transit.services.tests.test_postgresql_graph_artifact import inventory_metadata
from apps.transit.services.transfer_graph_artifact_service import (
    LEGACY_DISCOVERY,
    LEGACY_MATCHING,
    TransferGraphArtifactImport,
    artifact_discovery_profile,
)
from apps.transit.services.transfer_graph_logical_budget import (
    logical_connection_line,
    logical_ids_for_pair,
    register_artifact_logical_ids,
)
from apps.transit.services.transfer_graph_inventory import GraphInventory
from apps.transit.services.transfer_graph_pair_compatibility_service import ArtifactPairVerifier
from apps.transit.services.transfer_graph_storage_service import TransferGraphStorageService
from apps.transit.transfer_graph_models import (
    TransferGraphActiveRevision,
    TransferGraphConnection,
    TransferGraphLogicalDirection,
    TransferGraphPairCompatibility,
    TransferGraphPairResult,
    TransferGraphRevision,
    TransferGraphRevisionPair,
)


PAIR_BUILDER = "apps.transit.services.native_transfer_graph_service.build_route_connection_pair"


@override_settings(DEBUG=True)
class MixedTransferGraphTests(TransactionTestCase):
    """Keep real bounded builder transactions separate from graph writes."""

    def setUp(self):
        self.routes = {
            410: LineString((123.900, 10.310), (123.904, 10.310), srid=4326),
            510: LineString((123.902, 10.308), (123.902, 10.314), srid=4326),
            310: LineString((123.920, 10.330), (123.925, 10.330), srid=4326),
            725: LineString((123.901, 10.313), (123.906, 10.313), srid=4326),
        }
        self.codes = {410: "A", 510: "B", 310: "C", 725: "D"}
        self.legacy_ids = {410: 1, 510: 2, 310: 3}
        self.route_ids = {}
        for variant_id in self.legacy_ids:
            line = self.routes[variant_id]
            code = self.codes[variant_id]
            route = JeepneyRoute.objects.create(JRT_CODE=code)
            origin = TransitPoint.objects.create(TRPT_NAME=f"{code} origin", TRPT_POINT=line.interpolate_normalized(0))
            destination = TransitPoint.objects.create(
                TRPT_NAME=f"{code} destination",
                TRPT_POINT=line.interpolate_normalized(1),
            )
            JeepneyRouteVariant.objects.create(
                JRV_ID=variant_id,
                JRT_ID=route,
                JRV_ORIGIN_ID=origin,
                JRV_DESTINATION_ID=destination,
                JRV_GEOMETRY=line,
            )
            self.route_ids[variant_id] = route.pk
        self.route_ids[725] = 725
        self.artifact, self.source = self.make_historical_artifact()
        self.verifier = ArtifactPairVerifier(source_revision_id=self.source.pk, directory=self.artifact.directory)
        self.verifier.register_logical_ids()

    def make_historical_artifact(
        self,
        *,
        different_record=False,
    ):
        """Generate a tiny fixture in original ID order with an audited historical producer profile."""
        geometries = {logical_id: self.routes[key] for key, logical_id in self.legacy_ids.items()}
        route_codes = {logical_id: self.codes[key] for key, logical_id in self.legacy_ids.items()}
        rows = []
        for pair in combinations(geometries, 2):
            result = build_complete_pair(route_geometries=geometries, route_codes=route_codes, pair=pair)
            rows.extend(connection_record(link) for link in result.connections)
        metadata = inventory_metadata()
        del metadata["pair_builder_source"]
        metadata.update(
            discovery_source=LEGACY_DISCOVERY,
            matching_source=LEGACY_MATCHING,
            builder_source="c58e79145505427e526f3b8b65c3abbeea605d045aa972a80b8be9335793d2f1",
        )
        if different_record:
            record = min(rows, key=lambda row: row[6])
            record[6] += 0.125
            metadata["builder_source"] = "9b36ed542a11e2feb6b35a601c06c4d300fd9cd4d3e80680e48f3d78e32a4e29"
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        directory, _ = write_fixture(
            Path(temporary.name), geometries, route_codes, rows,
            inventory_metadata=metadata,
        )
        DevelopmentConnectionGraphIndex.publish(directory)
        index = DevelopmentConnectionGraphIndex(directory)
        artifact = TransferGraphArtifactImport(
            directory=directory,
            confirmation=str(connection.settings_dict["NAME"]),
            expected_sha256=index.graph_sha256,
        )
        self.assertEqual(artifact.profile, "reviewed_pre_extraction")
        report = artifact.apply()
        return artifact, TransferGraphRevision.objects.get(pk=report["database_revision_id"])

    def test_prepared_baseline_resumes_and_reuses_historical_receipts(self):
        receipt = self.verifier.certify_pair(410, 510)
        inventory = GraphInventory.from_revision(self.source)
        service = IncrementalTransferGraph(
            base_revision_id=self.source.pk,
            target=inventory,
            prepare_baseline=True,
        )
        before = TransferGraphConnection.objects.count()
        source_header = (self.source.TGRV_ARTIFACT_REVISION, self.source.TGRV_DISCOVERY_FINGERPRINT)
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            self.assertEqual(
                service.preview()["pair_operations"],
                {"reuse": 1, "verify": 2, "generate": 0, "recalculate": 0, "exclude": 0},
            )
            discovery.assert_not_called()
            first = service.build(artifact_directory=self.artifact.directory, maximum_pairs=1)
            self.assertEqual(first["status"], "partial")
            final = service.build(artifact_directory=self.artifact.directory)
        self.assertEqual(
            [call.kwargs["variant_pair"] for call in discovery.call_args_list],
            [(310, 410), (1, 3), (310, 510), (2, 3)],
        )
        self.assertEqual(first["revision_id"], final["revision_id"])
        self.assertEqual(final["completed_operations"], {"verified": 1, "reuse": 1})
        self.assertEqual(final["status"], "sealed")
        baseline = TransferGraphRevision.objects.get(pk=final["revision_id"])
        self.assertEqual(baseline.pair_memberships.count(), 3)
        self.assertTrue(baseline.pair_memberships.filter(
            TGPR_ID_id=receipt.TGPC_SOURCE.TGPR_ID_id,
        ).exists())
        self.assertEqual(TransferGraphPairCompatibility.objects.count(), 3)
        subsequent = IncrementalTransferGraph(base_revision_id=baseline.pk, target=inventory)
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            self.assertEqual(subsequent.build()["completed_operations"], {"reuse": 3})
        discovery.assert_not_called()
        self.assertEqual(TransferGraphConnection.objects.count(), before)
        self.source.refresh_from_db()
        self.assertEqual(source_header, (self.source.TGRV_ARTIFACT_REVISION, self.source.TGRV_DISCOVERY_FINGERPRINT))
        self.assertFalse(TransferGraphActiveRevision.objects.exists())

    def test_baseline_persists_complete_native_replay_when_historical_output_differs(self):
        artifact, source = self.make_historical_artifact(different_record=True)
        inventory = GraphInventory.from_revision(source)
        service = IncrementalTransferGraph(
            base_revision_id=source.pk, target=inventory, prepare_baseline=True,
        )
        before = TransferGraphConnection.objects.count()
        historical_result = source.pair_memberships.get(
            TGMP_LOW__TGVS_VARIANT_ID=410, TGMP_HIGH__TGVS_VARIANT_ID=510,
        ).TGPR_ID_id
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            report = service.build(artifact_directory=artifact.directory)
        self.assertEqual(report["status"], "sealed")
        self.assertEqual(report["completed_operations"], {"verified": 2, "replay_replaced": 1})
        self.assertEqual(
            [call.kwargs["variant_pair"] for call in discovery.call_args_list],
            [(310, 410), (1, 3), (310, 510), (2, 3), (410, 510)],
        )
        baseline = TransferGraphRevision.objects.get(pk=report["revision_id"])
        native = baseline.pair_memberships.get(
            TGMP_LOW__TGVS_VARIANT_ID=410, TGMP_HIGH__TGVS_VARIANT_ID=510,
        )
        self.assertNotEqual(native.TGPR_ID_id, historical_result)
        self.assertFalse(TransferGraphPairCompatibility.objects.filter(
            TGPC_SOURCE__TGPR_ID_id=historical_result,
            TGPC_NATIVE_FINGERPRINT=baseline.TGRV_DISCOVERY_FINGERPRINT,
        ).exists())
        self.assertGreater(TransferGraphConnection.objects.count(), before)
        self.assertTrue(TransferGraphPairResult.objects.filter(pk=historical_result).exists())
        historical = PostgreSQLConnectionGraphReader(source.pk)
        replacement = PostgreSQLConnectionGraphReader(baseline.pk)
        directions = ((410, 510), (510, 410))
        self.assertNotEqual(
            [list(historical.connections(*pair)) for pair in directions],
            [list(replacement.connections(*pair)) for pair in directions],
        )

    def draft(
        self,
        ids,
        *,
        geometries=None,
        codes=None,
    ):
        """Copy authored inputs into a new inactive native revision for one test."""
        revision = TransferGraphStorageService.create_revision(logical_byte_budget=True)
        for variant_id in ids:
            code = (codes or self.codes)[variant_id]
            TransferGraphStorageService.add_snapshot(
                revision_id=revision.pk,
                variant_id=variant_id,
                route_id=self.route_ids[variant_id],
                route_code=code,
                geometry=(geometries or self.routes)[variant_id],
                origin_name=f"{code} origin",
                destination_name=f"{code} destination",
            )
        return revision

    def link(
        self,
        revision,
        receipt,
    ):
        """Use the application gate that checks the receipt and current native profile."""
        return NativeTransferGraphService.link_verified_artifact_pair(revision_id=revision.pk, receipt_id=receipt.pk)

    def native(
        self,
        revision,
        first,
        second,
    ):
        """Calculate a requested fixture pair using its current immutable inputs."""
        return NativeTransferGraphService.store_pair(
            revision_id=revision.pk, first_variant_id=first, second_variant_id=second,
        )

    def test_seals_mixed_revision_with_shared_imported_and_native_edges(self):
        populated = self.verifier.certify_pair(510, 410)
        empty_replay = self.verifier.verify_pair(310, 410)
        self.assertEqual(empty_replay.logical_ids, (3, 1))
        self.assertTrue(empty_replay.artifact_order_matches_native)
        self.assertEqual(empty_replay.counts, (0, 0))
        self.assertEqual(
            empty_replay.native_progress.broad_phase_work,
            empty_replay.artifact_order_progress.broad_phase_work,
        )
        empty = self.verifier.certify_pair(310, 410)
        original_count = TransferGraphConnection.objects.count()
        mixed = self.draft((410, 510, 310, 725))
        attached = self.link(mixed, populated)
        self.link(mixed, empty)
        self.assertEqual(TransferGraphConnection.objects.count(), original_count)
        self.assertEqual(attached.TGPR_ID_id, populated.TGPC_SOURCE.TGPR_ID_id)
        for pair in ((310, 510), (310, 725), (410, 725), (510, 725)):
            self.native(mixed, *pair)
        TransferGraphStorageService.seal_revision(mixed.pk)
        reader = PostgreSQLConnectionGraphReader(mixed.pk)
        imported = self.artifact.reader.block(410, 510)
        self.assertEqual((reader.block(410, 510).count, reader.block(410, 510).length), (imported.count, imported.length))
        self.assertEqual(list(reader.connections(410, 510)), list(self.artifact.reader.connections(410, 510)))
        self.assertEqual((reader.block(310, 410).count, reader.block(310, 410).length), (0, 0))
        self.assertEqual(list(reader.connections(310, 410)), [])
        native = list(reader.connections(510, 725))
        self.assertTrue(native)
        logical_ids = logical_ids_for_pair((510, 725))
        self.assertEqual(logical_ids, {510: 2, 725: 4})
        expected = sum(len(logical_connection_line(link, logical_ids)) for link in native)
        self.assertEqual(reader.block(510, 725).length, expected)
        self.assertEqual(self.source.TGRV_DISCOVERY_FINGERPRINT, self.verifier.artifact_fingerprint)
        self.assertNotEqual(mixed.TGRV_DISCOVERY_FINGERPRINT, self.source.TGRV_DISCOVERY_FINGERPRINT)
        self.assertFalse(TransferGraphActiveRevision.objects.exists())
        with self.assertRaises(IntegrityError), transaction.atomic():
            TransferGraphPairCompatibility.objects.filter(pk=populated.pk).update(TGPC_RECORD_SHA256="a" * 64)
        with self.assertRaises(IntegrityError), transaction.atomic():
            TransferGraphRevision.objects.filter(pk=self.source.pk).update(TGRV_LOGICAL_BYTE_VERSION=1)

    def test_missing_proof_and_changed_inputs_cannot_link_historical_result(self):
        receipt = self.verifier.certify_pair(410, 510)
        unsupported = self.draft((310, 510))
        unverified = self.source.pair_memberships.get(TGMP_LOW__TGVS_VARIANT_ID=310, TGMP_HIGH__TGVS_VARIANT_ID=510)
        with self.assertRaises(IntegrityError):
            TransferGraphStorageService.link_pair(
                revision_id=unsupported.pk,
                first_variant_id=310,
                second_variant_id=510,
                artifact_byte_costs=(0, 0),
                compatible_result=unverified.TGPR_ID,
            )
        wrong_cost = self.draft((410, 510))
        with self.assertRaises(IntegrityError):
            TransferGraphStorageService.link_pair(
                revision_id=wrong_cost.pk,
                first_variant_id=410,
                second_variant_id=510,
                artifact_byte_costs=(1, 1),
                compatible_result=receipt.TGPC_SOURCE.TGPR_ID,
            )
        for change in (
            {"codes": {**self.codes, 410: "RENAMED"}},
            {"geometries": {**self.routes, 410: LineString(*reversed(self.routes[410].coords), srid=4326)}},
        ):
            with self.subTest(change=change):
                draft = self.draft((410, 510), **change)
                with self.assertRaisesMessage(ValidationError, "inputs differ"):
                    self.link(draft, receipt)
        with patch("apps.transit.services.route_connection_pair_builder.PAIR_SECONDS", 31):
            changed_runtime = self.draft((410, 510))
            with self.assertRaisesMessage(ValidationError, "no compatibility proof"):
                self.link(changed_runtime, receipt)

    def test_unknown_producer_and_incomplete_or_changed_replays_fail_closed(self):
        metadata = inventory_metadata()
        metadata["discovery_source"] = "0" * 64
        with self.assertRaisesMessage(ValueError, "sources are incompatible"):
            artifact_discovery_profile(metadata, metadata["spatial_version"])
        complete = build_complete_pair(
            route_geometries=self.routes,
            route_codes=self.codes,
            pair=(410, 510),
        )
        unequal = replace(complete, connections=[replace(complete.connections[0], straight_line_distance_meters=1)])
        with patch("apps.transit.services.transfer_graph_pair_compatibility_service.build_complete_pair", return_value=unequal):
            with self.assertRaisesMessage(ValidationError, "differs from the authenticated"):
                self.verifier.certify_pair(410, 510)
        incomplete = replace(complete, progress=replace(complete.progress, stop_reason="segment_pair_budget"))
        with patch("apps.transit.services.native_transfer_graph_service.build_route_connection_pair", return_value=incomplete):
            with self.assertRaisesMessage(ValidationError, "did not produce a complete"):
                self.verifier.certify_pair(410, 510)
        self.assertFalse(TransferGraphPairCompatibility.objects.exists())

    def test_numeric_id_flip_is_exercised_for_populated_directed_blocks(self):
        first = LineString((-0.001953125, 0), (0.001953125, 0), srid=4326)
        second = LineString((0, -0.001953125), (0, 0.001953125), srid=4326)
        regular = build_complete_pair(
            route_geometries={1: first, 2: second},
            route_codes={1: "A", 2: "B"},
            pair=(1, 2),
        )
        flipped = build_complete_pair(
            route_geometries={1: second, 2: first},
            route_codes={1: "B", 2: "A"},
            pair=(1, 2),
        )
        remapped = [
            replace(link, from_variant_id=3 - link.from_variant_id, to_variant_id=3 - link.to_variant_id)
            for link in flipped.connections
        ]
        self.assertTrue(regular.connections)
        for pair in ((1, 2), (2, 1)):
            self.assertEqual(
                [link for link in regular.connections if (link.from_variant_id, link.to_variant_id) == pair],
                [link for link in remapped if (link.from_variant_id, link.to_variant_id) == pair],
            )
        for metric in ("broad_phase_work", "accepted_segment_pairs", "retained_connections"):
            self.assertEqual(getattr(regular.progress, metric), getattr(flipped.progress, metric))

    def test_logical_ids_and_native_pair_costs_survive_revision_reuse(self):
        first = self.draft((510, 725))
        membership = self.native(first, 725, 510)
        result_count = TransferGraphPairResult.objects.count()
        second = self.draft((725, 510))
        with patch("apps.transit.services.native_transfer_graph_service.build_complete_pair", side_effect=AssertionError):
            reused = self.native(second, 510, 725)
        self.assertEqual(membership.TGPR_ID_id, reused.TGPR_ID_id)
        self.assertEqual(membership.TGMP_ARTIFACT_FORWARD_BYTES, reused.TGMP_ARTIFACT_FORWARD_BYTES)
        self.assertEqual(TransferGraphPairResult.objects.count(), result_count)
        self.assertEqual(logical_ids_for_pair((510, 725)), {510: 2, 725: 4})
        self.verifier.register_logical_ids()
        for collision in ({410: 9}, {900: 1}, {901: 12, 902: 12}):
            with self.subTest(collision=collision), self.assertRaises(ValidationError):
                register_artifact_logical_ids(collision)
        with self.assertRaises(IntegrityError), transaction.atomic():
            TransferGraphLogicalDirection.objects.filter(pk=1).update(TGLD_VARIANT_ID=999)
        self.assertEqual(TransferGraphLogicalDirection.objects.count(), 4)

    def test_native_sealing_rejects_missing_and_wrong_directed_costs(self):
        revision = self.draft((410, 510))
        with self.assertRaises(IntegrityError):
            TransferGraphStorageService.link_pair(revision_id=revision.pk, first_variant_id=410, second_variant_id=510)
        membership = TransferGraphStorageService.link_pair(
            revision_id=revision.pk, first_variant_id=410, second_variant_id=510, artifact_byte_costs=(1, 1),
        )
        calculation = build_complete_pair(route_geometries=self.routes, route_codes=self.codes, pair=(410, 510))
        with self.assertRaisesMessage(ValidationError, "do not match"):
            TransferGraphStorageService.complete_pair(
                membership_id=membership.pk,
                computation_fingerprint=revision.TGRV_DISCOVERY_FINGERPRINT,
                connections=calculation.connections,
            )
        self.assertFalse(membership.TGPR_ID.directions.exists())
        with self.assertRaises(ValidationError):
            TransferGraphStorageService.seal_revision(revision.pk)
        with self.assertRaisesMessage(ValueError, "must be sealed"):
            PostgreSQLConnectionGraphReader(revision.pk)

    def test_sealing_rechecks_costs_for_a_reused_final_native_result(self):
        built = self.draft((410, 510))
        pair = self.native(built, 410, 510)
        TransferGraphStorageService.seal_revision(built.pk)
        self.assertGreater(pair.TGMP_ARTIFACT_FORWARD_BYTES, 1)
        revision = self.draft((410, 510))
        reused = TransferGraphStorageService.link_pair(
            revision_id=revision.pk,
            first_variant_id=410,
            second_variant_id=510,
            artifact_byte_costs=(1, pair.TGMP_ARTIFACT_REVERSE_BYTES),
        )
        self.assertEqual(reused.TGPR_ID_id, pair.TGPR_ID_id)
        with self.assertRaises(IntegrityError):
            TransferGraphStorageService.seal_revision(revision.pk)
        revision.refresh_from_db()
        self.assertEqual(revision.TGRV_STATE, TransferGraphRevision.State.BUILDING)

    def test_native_budget_thresholds_use_full_logical_blocks_after_filtering(self):
        revision = self.draft((410, 510))
        self.native(revision, 410, 510)
        TransferGraphStorageService.seal_revision(revision.pk)
        reader = PostgreSQLConnectionGraphReader(revision.pk)
        block = reader.block(410, 510)
        connections = list(reader.connections(410, 510))
        logical_ids = {410: 1, 510: 2}
        self.assertEqual(block.count, len(connections))
        self.assertEqual(block.length, sum(len(logical_connection_line(link, logical_ids)) for link in connections))
        self.assertEqual(list(reader.connections(410, 510, earliest_alighting=1.0)), [])
        self.assertEqual(reader.block(410, 510), block)

        def search():
            """Use unchanged search machinery with the requested fixture read boundary."""
            progress = CoordinateJourneySearchProgress()
            journeys = CoordinateJourneyService.search(
                origin=Point(123.9002, 10.310, srid=4326),
                destination=Point(123.902, 10.3135, srid=4326),
                route_geometries={key: self.routes[key] for key in (410, 510)},
                route_codes={key: self.codes[key] for key in (410, 510)},
                connection_index=reader,
                allow_provisional_transfers=True,
                limits=CoordinateJourneySearchLimits(
                    max_transfers=1, maximum_access_distance_meters=20, maximum_egress_distance_meters=20,
                ),
                progress=progress,
            )
            return journeys, progress

        for setting, limit in (("MAX_CONNECTION_BYTES", block.length), ("MAX_CONNECTION_RECORDS", block.count)):
            prefix = "apps.transit.services.coordinate_journey_service."
            with patch(prefix + setting, limit):
                journeys, progress = search()
                self.assertTrue(journeys)
                self.assertEqual(progress.directional.connection_bytes_read, block.length)
                self.assertIsNone(progress.incomplete_reason)
            with patch(prefix + setting, limit - 1):
                journeys, progress = search()
                self.assertFalse(journeys)
                self.assertEqual(progress.incomplete_reason, "connection_budget")
