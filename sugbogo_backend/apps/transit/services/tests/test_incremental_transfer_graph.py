"""Exercise incremental work, persistence and reader parity on isolated PostGIS fixtures."""

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from io import StringIO
from itertools import combinations
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from unittest.mock import patch

from django.contrib.gis.geos import LineString, Point
from django.core.management import CommandError, call_command
from django.db import IntegrityError, connection, connections, transaction
from django.test import TransactionTestCase, override_settings
from rest_framework.exceptions import ValidationError

from apps.transit.services.coordinate_journey_service import (
    CoordinateJourneySearchLimits,
    CoordinateJourneySearchProgress,
    CoordinateJourneyService,
)
from apps.transit.services.incremental_transfer_graph_service import GraphBuildError, IncrementalTransferGraph
from apps.transit.services.native_transfer_graph_service import NativeTransferGraphService
from apps.transit.services.postgresql_connection_graph_reader import PostgreSQLConnectionGraphReader
from apps.transit.services.route_connection_pair_builder import build_route_connection_pair
from apps.transit.services.route_connection_service import RouteConnectionBudgetExceeded
from apps.transit.services.transfer_graph_inventory import GraphInventory
from apps.transit.services.transfer_graph_logical_budget import logical_ids_for_pair
from apps.transit.services.transfer_graph_storage_service import TransferGraphStorageService
from apps.transit.transfer_graph_models import (
    TransferGraphActiveRevision,
    TransferGraphBuild,
    TransferGraphConnection,
    TransferGraphPairResult,
    TransferGraphRevision,
)


PAIR_BUILDER = "apps.transit.services.native_transfer_graph_service.build_route_connection_pair"
DISCOVERY_VERSION = "apps.transit.services.transfer_graph_storage_service.DISCOVERY_STORAGE_VERSION"


@override_settings(DEBUG=True)
class IncrementalTransferGraphTests(TransactionTestCase):
    """Count real discovery calls and compare sealed revisions through unchanged routing."""

    def setUp(self):
        self.routes = {
            1: LineString((123.900, 10.310), (123.904, 10.310), srid=4326),
            2: LineString((123.902, 10.308), (123.902, 10.314), srid=4326),
            3: LineString((123.901, 10.313), (123.906, 10.313), srid=4326),
            4: LineString((123.900, 10.310), (123.950, 10.340), srid=4326),
            5: LineString((123.947, 10.330), (123.947, 10.350), srid=4326),
        }
        self.source = self.inventory((1, 2, 3))
        self.base = self.fresh(self.source)

    def inventory(self, variants):
        """Use the same immutable payload validation as the management command."""
        return GraphInventory.from_payload({
            "directions": [
                {
                    "variant_id": variant,
                    "route_id": variant,
                    "route_code": chr(64 + variant),
                    "geometry": self.routes[variant].ewkt,
                    "origin_name": f"Origin {variant}",
                    "destination_name": f"Destination {variant}",
                }
                for variant in variants
            ],
        })

    def fresh(self, inventory):
        """Build directly with the native writer as a reference, without incremental planning."""
        revision = TransferGraphStorageService.create_revision(logical_byte_budget=True)
        for direction in inventory.directions:
            TransferGraphStorageService.add_snapshot(
                revision_id=revision.pk,
                variant_id=direction.variant_id,
                route_id=direction.route_id,
                route_code=direction.route_code,
                geometry=direction.geometry,
                origin_name=direction.origin_name,
                destination_name=direction.destination_name,
            )
        for first, second in combinations(inventory.directions, 2):
            NativeTransferGraphService.store_pair(
                revision_id=revision.pk,
                first_variant_id=first.variant_id,
                second_variant_id=second.variant_id,
            )
        TransferGraphStorageService.seal_revision(revision.pk)
        return revision

    def plan(self, target):
        """Pin the fixture base and a supplied immutable target."""
        return IncrementalTransferGraph(base_revision_id=self.base.pk, target=target)

    def measured_build(
        self,
        label,
        target,
        expected_calls,
        expected_actions,
    ):
        """Report actual work counts and connection row growth for the milestone."""
        before = TransferGraphConnection.objects.count()
        service = self.plan(target)
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            preview = service.preview()
            discovery.assert_not_called()
            self.assertFalse(TransferGraphBuild.objects.exists())
            result = service.build()
        calls = [call.kwargs["variant_pair"] for call in discovery.call_args_list]
        self.assertEqual(calls, expected_calls)
        self.assertEqual(len(set(calls)), len(calls))
        self.assertEqual(preview["pair_operations"], expected_actions)
        self.assertEqual(result["status"], "sealed")
        revisions = TransferGraphRevision.objects.in_bulk((self.base.pk, result["revision_id"]))
        base_pairs = set(revisions[self.base.pk].pair_memberships.values_list("TGPR_ID_id", flat=True))
        target_pairs = set(revisions[result["revision_id"]].pair_memberships.values_list("TGPR_ID_id", flat=True))
        self.assertEqual(len(base_pairs & target_pairs), expected_actions["reuse"])
        self.assertFalse(TransferGraphActiveRevision.objects.exists())
        print("INCREMENTAL_FIXTURE " + json.dumps({
            "scenario": label,
            "discovery_calls": len(calls),
            "connection_row_growth": TransferGraphConnection.objects.count() - before,
            **expected_actions,
        }), flush=True)
        return result

    def test_add_one_direction(self):
        self.measured_build(
            "add_one",
            self.inventory((1, 2, 3, 4)),
            [(1, 4), (2, 4), (3, 4)],
            {"reuse": 3, "verify": 0, "generate": 3, "recalculate": 0, "exclude": 0},
        )

    def test_add_two_directions_in_one_cross_city_batch(self):
        target = self.inventory((1, 2, 3, 4, 5))
        self.assertEqual(self.plan(target).preview()["changes"]["added"], [4, 5])
        result = self.measured_build(
            "add_two",
            target,
            [(1, 4), (1, 5), (2, 4), (2, 5), (3, 4), (3, 5), (4, 5)],
            {"reuse": 3, "verify": 0, "generate": 7, "recalculate": 0, "exclude": 0},
        )
        reader = PostgreSQLConnectionGraphReader(result["revision_id"])
        self.assertGreater(reader.block(4, 5).count, 0)

    def test_geometry_edit_only_recalculates_incident_pairs(self):
        self.routes[1] = LineString((123.900, 10.310), (123.905, 10.310), srid=4326)
        target = self.inventory((1, 2, 3))
        self.assertEqual(self.plan(target).preview()["changes"]["geometry_modified"], [1])
        self.measured_build(
            "geometry_edit",
            target,
            [(1, 2), (1, 3)],
            {"reuse": 1, "verify": 0, "generate": 0, "recalculate": 2, "exclude": 0},
        )

    def test_reversing_ordered_geometry_invalidates_incident_pairs(self):
        self.routes[1] = LineString(*reversed(self.routes[1].coords), srid=4326)
        self.measured_build(
            "geometry_reversal",
            self.inventory((1, 2, 3)),
            [(1, 2), (1, 3)],
            {"reuse": 1, "verify": 0, "generate": 0, "recalculate": 2, "exclude": 0},
        )

    def test_route_code_and_equal_geometry_exclusions(self):
        target = GraphInventory((
            self.source.directions[0],
            replace(self.source.directions[1], route_code="A"),
            self.source.directions[2],
        ))
        self.assertEqual(self.plan(target).preview()["changes"]["route_code_modified"], [2])
        self.measured_build(
            "route_code_edit",
            target,
            [(2, 3)],
            {"reuse": 1, "verify": 0, "generate": 0, "recalculate": 1, "exclude": 1},
        )
        self.routes[2] = self.routes[1].clone()
        excluded = self.plan(self.inventory((1, 2, 3))).preview()["excluded_pairs"]
        self.assertEqual(excluded, ((1, 2),))

    def test_direction_removal_keeps_history_and_removes_adjacency(self):
        target = self.inventory((1, 3))
        self.assertEqual(self.plan(target).preview()["changes"]["removed"], [2])
        result = self.measured_build(
            "remove_direction",
            target,
            [],
            {"reuse": 1, "verify": 0, "generate": 0, "recalculate": 0, "exclude": 2},
        )
        reader = PostgreSQLConnectionGraphReader(result["revision_id"])
        self.assertEqual(reader.block(1, 3).count, 0)
        self.assertEqual(reader.block(1, 3).length, 0)
        self.assertEqual(tuple(reader.nonempty_pairs()), ())
        with self.assertRaises(KeyError):
            reader.block(1, 2)
        self.assertGreater(PostgreSQLConnectionGraphReader(self.base.pk).block(1, 2).count, 0)

    def test_metadata_only_reuses_all_pairs_and_logical_ids(self):
        target = GraphInventory((
            replace(self.source.directions[0], route_id=61, origin_name="Updated terminal"),
            *self.source.directions[1:],
        ))
        self.assertEqual(self.plan(target).preview()["changes"]["metadata_only"], [1])
        old_ids = logical_ids_for_pair((1, 2))
        result = self.measured_build(
            "metadata_only",
            target,
            [],
            {"reuse": 3, "verify": 0, "generate": 0, "recalculate": 0, "exclude": 0},
        )
        revision = TransferGraphRevision.objects.get(pk=result["revision_id"])
        self.assertEqual(GraphInventory.from_revision(revision), target)
        self.assertEqual(logical_ids_for_pair((1, 2)), old_ids)

    def test_identical_inventory_and_repeated_build_perform_no_discovery(self):
        first = self.measured_build(
            "identical_inventory",
            self.source,
            [],
            {"reuse": 3, "verify": 0, "generate": 0, "recalculate": 0, "exclude": 0},
        )
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            repeat = self.plan(self.source).build()
        discovery.assert_not_called()
        self.assertEqual(repeat["revision_id"], first["revision_id"])
        self.assertEqual(TransferGraphBuild.objects.count(), 1)
        self.assertEqual(repeat["resumed_pairs"], 3)
        next_build = IncrementalTransferGraph(
            base_revision_id=first["revision_id"],
            target=self.source,
        )
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            second = next_build.build()
        discovery.assert_not_called()
        self.assertNotEqual(second["revision_id"], first["revision_id"])
        self.assertEqual(second["completed_operations"], {"reuse": 3})
        self.assertEqual(TransferGraphPairResult.objects.count(), 3)

    def test_empty_target_and_new_direction_without_eligible_pairs(self):
        for variants in ((), (5,)):
            target = self.inventory(variants)
            with self.subTest(variants=variants):
                service = self.plan(target)
                with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
                    result = service.build()
                discovery.assert_not_called()
                reader = PostgreSQLConnectionGraphReader(result["revision_id"])
                self.assertEqual(reader.variant_count, len(variants))
                self.assertEqual(tuple(reader.nonempty_pairs()), ())
                if variants:
                    self.assertIn(5, logical_ids_for_pair((5,)))

    def test_new_discovery_fingerprint_invalidates_all_base_results(self):
        with patch(DISCOVERY_VERSION, 999):
            self.measured_build(
                "discovery_change",
                self.source,
                [(1, 2), (1, 3), (2, 3)],
                {"reuse": 0, "verify": 0, "generate": 0, "recalculate": 3, "exclude": 0},
            )

    def test_interruption_and_budget_failure_resume_committed_pairs(self):
        service = self.plan(self.inventory((1, 2, 3, 4)))
        partial = service.build(maximum_pairs=3)
        self.assertEqual(partial["pending"], 3)
        with self.assertRaisesMessage(ValueError, "must be sealed"):
            PostgreSQLConnectionGraphReader(partial["revision_id"])
        with patch(PAIR_BUILDER, side_effect=RouteConnectionBudgetExceeded()):
            with self.assertRaisesMessage(GraphBuildError, "Pair (2, 4) failed"):
                service.build()
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            final = service.build()
        self.assertEqual([call.kwargs["variant_pair"] for call in discovery.call_args_list], [(2, 4), (3, 4)])
        self.assertEqual(final["revision_id"], partial["revision_id"])
        self.assertEqual(final["resumed_pairs"], 4)
        self.assertEqual(final["status"], "sealed")

    def test_inventory_change_fences_sealing_and_new_build_supersedes_old_draft(self):
        older = self.plan(self.source)
        with self.assertRaisesMessage(ValueError, "target changed"):
            older.build(check_input=self.changed_input())
        draft = TransferGraphBuild.objects.get(TGBL_KEY=older.key).TGBL_TARGET
        self.assertEqual(draft.pair_memberships.count(), 3)
        with self.assertRaisesMessage(IntegrityError, "inventory is pinned"):
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute(
                        'DELETE FROM "TRANSFER_GRAPH_ROUTE_SNAPSHOT" WHERE "TGRV_ID" = %s AND "TGVS_VARIANT_ID" = 3',
                        [draft.pk],
                    )
        newer = self.plan(self.inventory((1, 3))).build()
        self.assertEqual(newer["status"], "sealed")
        with self.assertRaisesMessage(ValidationError, "superseded"):
            older.build()
        with self.assertRaisesMessage(IntegrityError, "superseded"):
            TransferGraphStorageService.seal_revision(draft.pk)
        sealed = TransferGraphRevision.objects.get(pk=newer["revision_id"])
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                sealed.route_snapshots.filter(TGVS_VARIANT_ID=3).update(TGVS_ORIGIN_NAME="Unpublished edit")

    @staticmethod
    def changed_input():
        """Simulate a caller's immutable-input check changing before the final seal."""
        checks = iter((False, True))

        def check():
            if next(checks):
                raise ValueError("target changed")

        return check

    def test_concurrent_same_target_has_one_builder_and_one_revision(self):
        service = self.plan(self.source)
        running = Event()
        release = Event()

        def check_input():
            running.set()
            if not release.wait(15):
                raise RuntimeError("Timed out waiting for the overlapping build attempt.")

        def build_in_worker():
            try:
                return service.build(check_input=check_input)
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(build_in_worker)
            try:
                self.assertTrue(running.wait(15))
                with self.assertRaisesMessage(ValueError, "already running"):
                    self.plan(self.source).build()
            finally:
                release.set()
            result = first.result(timeout=15)
        self.assertEqual(result["status"], "sealed")
        self.assertEqual(TransferGraphBuild.objects.count(), 1)

    def test_unstarted_plan_is_stale_after_another_target_is_requested(self):
        older = self.plan(self.inventory((1, 2, 3, 4)))
        self.plan(self.source).build()
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            with self.assertRaisesMessage(ValidationError, "superseded this plan"):
                older.build()
        discovery.assert_not_called()
        self.assertEqual(TransferGraphBuild.objects.count(), 1)

    def test_build_requires_independent_pair_transactions(self):
        with transaction.atomic():
            with self.assertRaisesMessage(ValidationError, "outside an enclosing transaction"):
                self.plan(self.source).build()
        self.assertFalse(TransferGraphBuild.objects.exists())

    def test_command_previews_json_and_checks_local_database(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        path = Path(temp.name) / "target.json"
        path.write_text('{"directions":[]}', encoding="utf-8")
        output = StringIO()
        options = {
            "base_revision": self.base.pk,
            "target_inventory": str(path),
            "confirm_database": connection.settings_dict["NAME"],
            "stdout": output,
        }
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            call_command("build_transfer_graph_revision", **options)
        discovery.assert_not_called()
        self.assertEqual(json.loads(output.getvalue())["pair_operations"]["exclude"], 3)
        self.assertFalse(TransferGraphBuild.objects.exists())
        output.truncate(0)
        output.seek(0)
        call_command("build_transfer_graph_revision", apply=True, **options)
        self.assertEqual(json.loads(output.getvalue())["status"], "sealed")
        options["confirm_database"] = "wrong_database"
        with self.assertRaises(CommandError):
            call_command("build_transfer_graph_revision", **options)

    def test_incremental_and_fresh_reader_connections_costs_ranking_and_coverage_match(self):
        target = self.inventory((1, 2, 3, 4))
        result = self.plan(target).build()
        with patch(DISCOVERY_VERSION, 999), patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            fresh = self.fresh(target)
        self.assertEqual(discovery.call_count, 6)
        incremental_reader = PostgreSQLConnectionGraphReader(result["revision_id"])
        fresh_reader = PostgreSQLConnectionGraphReader(fresh.pk)
        self.assertEqual(set(incremental_reader.nonempty_pairs()), set(fresh_reader.nonempty_pairs()))
        for first, second in combinations((1, 2, 3, 4), 2):
            for start, end in ((first, second), (second, first)):
                self.assertEqual(incremental_reader.block(start, end).count, fresh_reader.block(start, end).count)
                self.assertEqual(incremental_reader.block(start, end).length, fresh_reader.block(start, end).length)
                self.assertEqual(
                    list(incremental_reader.connections(start, end)),
                    list(fresh_reader.connections(start, end)),
                )
        full = self.compare_searches(target, incremental_reader, fresh_reader)
        self.assertTrue(full[0])
        self.assertIsNone(full[1].incomplete_reason)
        with patch("apps.transit.services.coordinate_journey_service.MAX_CONNECTION_BYTES", 1):
            limited = self.compare_searches(target, incremental_reader, fresh_reader)
        self.assertEqual(limited[1].incomplete_reason, "connection_budget")
        self.assertGreaterEqual(
            TransferGraphPairResult.objects.filter(TGPR_STATE=TransferGraphPairResult.State.EMPTY).count(),
            2,
        )

    def compare_searches(
        self,
        target,
        incremental,
        fresh,
    ):
        """Compare full ranked journeys plus the complete search progress report."""
        responses = []
        for reader in (incremental, fresh):
            progress = CoordinateJourneySearchProgress()
            journeys = CoordinateJourneyService.search(
                origin=Point(123.9002, 10.310, srid=4326),
                destination=Point(123.9055, 10.313, srid=4326),
                route_geometries={item.variant_id: item.geometry for item in target.directions},
                route_codes={item.variant_id: item.route_code for item in target.directions},
                connection_index=reader,
                allow_provisional_transfers=True,
                limits=CoordinateJourneySearchLimits(
                    max_transfers=2,
                    maximum_access_distance_meters=20,
                    maximum_egress_distance_meters=20,
                ),
                progress=progress,
            )
            responses.append((journeys, progress))
        self.assertEqual(*responses)
        return responses[0]
