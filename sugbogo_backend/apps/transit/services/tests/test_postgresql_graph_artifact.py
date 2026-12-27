"""Exercise inactive artifact backfill and compare both graph readers on PostGIS."""

import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from io import StringIO
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
from time import perf_counter
from unittest.mock import patch

from django.contrib.gis.geos import Point
from django.core.management import call_command
from django.core.management.base import CommandError
from django.core import signing
from django.db import connection, transaction
from django.test import TestCase, TransactionTestCase, override_settings
from rest_framework.exceptions import ValidationError

from apps.explorer_operations.explore_businesses.services import experimental_itinerary_service
from apps.explorer_operations.explore_businesses.views.tests import test_experimental_itinerary_views as itinerary_fixtures
from apps.transit.models import JeepneyRoute, JeepneyRouteVariant, TransitPoint
from apps.transit.services.coordinate_journey_service import (
    CoordinateJourneySearchLimits,
    CoordinateJourneySearchProgress,
    CoordinateJourneyService,
)
from apps.transit.services.development_connection_graph_index import DevelopmentConnectionGraphIndex
from apps.transit.services.postgresql_connection_graph_reader import (
    PostgreSQLConnectionGraphReader,
    directed_summaries,
    ordered_connections,
)
from apps.transit.services.route_connection_service import TransferValidationStatus
from apps.transit.services.tests.test_development_connection_graph_index import GraphIndexFixture, write_fixture
from apps.transit.services.transfer_graph_artifact_service import (
    LEGACY_DISCOVERY,
    LEGACY_MATCHING,
    TransferGraphArtifactImport,
    _import_lock,
    _producer_sources,
    artifact_discovery_profile,
)
from apps.transit.services.transfer_graph_storage_service import TransferGraphStorageService
from apps.transit.transfer_graph_models import (
    TransferGraphActiveRevision,
    TransferGraphConnection,
    TransferGraphDirection,
    TransferGraphPairResult,
    TransferGraphRevision,
)


def inventory_metadata():
    """Give fixtures the same discovery provenance fields as the current file builder."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT PostGIS_Full_Version()")
        spatial_version = cursor.fetchone()[0]
    return {
        **{
            name: hashlib.sha256(source).hexdigest()
            for name, source in _producer_sources().items()
        },
        "limits": [100_000, 250_000, 50_000, 134_217_728, 30],
        "spatial_version": spatial_version,
    }


class ArtifactFixture(GraphIndexFixture):
    """Map the established traversal fixture to intentionally reversed managed IDs."""

    def setUp(self):
        super().setUp()
        self.enterContext(override_settings(DEBUG=True))
        self.managed = {1: 1030, 2: 1019, 3: 1005}
        self.managed_routes = {}
        self.managed_codes = {}
        for artifact_id, geometry in self.routes.items():
            variant_id = self.managed[artifact_id]
            code = self.codes[artifact_id]
            route, _ = JeepneyRoute.objects.get_or_create(JRT_CODE=code)
            origin = TransitPoint.objects.create(
                TRPT_NAME=f"Origin {code}",
                TRPT_POINT=geometry.interpolate_normalized(0),
            )
            destination = TransitPoint.objects.create(
                TRPT_NAME=f"Destination {code}",
                TRPT_POINT=geometry.interpolate_normalized(1),
            )
            JeepneyRouteVariant.objects.create(
                JRV_ID=variant_id,
                JRT_ID=route,
                JRV_ORIGIN_ID=origin,
                JRV_DESTINATION_ID=destination,
                JRV_GEOMETRY=geometry,
            )
            self.managed_routes[variant_id] = geometry
            self.managed_codes[variant_id] = code
        self.verified_artifact = self.make_artifact()

    def make_artifact(
        self,
        *,
        rows=None,
        metadata=None,
        codes=None,
    ):
        """Build an independently disposable fixture with a verified index."""
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        directory, _ = write_fixture(
            Path(temporary.name),
            self.routes,
            self.codes if codes is None else codes,
            self.ordered if rows is None else rows,
            inventory_metadata=inventory_metadata() if metadata is None else metadata,
        )
        DevelopmentConnectionGraphIndex.publish(directory)
        return directory

    def prepare(self, directory=None):
        """Open an artifact with the checksum required for apply."""
        if directory is None:
            directory = self.verified_artifact
        return TransferGraphArtifactImport(
            directory=directory,
            confirmation=str(connection.settings_dict["NAME"]),
            expected_sha256=DevelopmentConnectionGraphIndex(directory).graph_sha256,
        )

    def search(
        self,
        reader,
        destination,
        *,
        depth=2,
    ):
        """Inject a reader through the existing coordinate search contract."""
        progress = CoordinateJourneySearchProgress()
        journeys = CoordinateJourneyService.search(
            origin=self.origin,
            destination=destination,
            route_geometries=self.managed_routes,
            route_codes=self.managed_codes,
            connection_index=reader,
            allow_provisional_transfers=True,
            limits=CoordinateJourneySearchLimits(
                max_transfers=depth,
                maximum_access_distance_meters=20,
                maximum_egress_distance_meters=20,
            ),
            progress=progress,
        )
        return journeys, progress


class PostgreSQLArtifactTests(ArtifactFixture, TestCase):
    """Check artifact validation, staging, and exact reader budget parity."""

    def test_preview_confirmation_resumption_and_reuse(self):
        artifact = self.prepare()
        stdout = StringIO()
        options = {
            "artifact_directory": str(self.verified_artifact),
            "confirm_database": str(connection.settings_dict["NAME"]),
        }
        call_command("import_transfer_graph_artifact", stdout=stdout, **options)
        self.assertEqual(json.loads(stdout.getvalue())["status"], "validated")
        self.assertFalse(TransferGraphRevision.objects.exists())
        with self.assertRaises(CommandError):
            call_command("import_transfer_graph_artifact", apply=True, **options)

        first = artifact.apply(maximum_pairs=1)
        self.assertEqual((first["status"], first["pending"]), ("partial", 2))
        with self.assertRaisesMessage(ValueError, "must be sealed"):
            PostgreSQLConnectionGraphReader(first["database_revision_id"])
        second = self.prepare().apply(maximum_pairs=1)
        self.assertEqual((second["status"], second["pending"]), ("partial", 1))
        third = self.prepare().apply(maximum_pairs=1)
        self.assertEqual((third["status"], third["pending"]), ("sealed", 0))
        self.assertEqual(first["database_revision_id"], third["database_revision_id"])
        repeat = self.prepare().apply()
        self.assertEqual(repeat["reused"], 3)
        self.assertEqual(TransferGraphRevision.objects.count(), 1)
        self.assertEqual(TransferGraphConnection.objects.count(), 6)
        self.assertFalse(TransferGraphActiveRevision.objects.exists())

    def test_another_inventory_revision_reuses_edges_with_exact_artifact_costs(self):
        first = self.prepare().apply()
        TransitPoint.objects.filter(TRPT_NAME="Origin A").update(TRPT_NAME="Updated label")
        second = self.prepare().apply()
        self.assertNotEqual(first["database_revision_id"], second["database_revision_id"])
        self.assertEqual(second["reused"], 3)
        self.assertEqual(TransferGraphPairResult.objects.count(), 3)
        self.assertEqual(TransferGraphConnection.objects.count(), 6)
        file_reader = self.prepare().reader
        for report in (first, second):
            database = PostgreSQLConnectionGraphReader(report["database_revision_id"])
            self.assertEqual(set(file_reader.nonempty_pairs()), set(database.nonempty_pairs()))
            for pair in ((1030, 1019), (1019, 1030), (1030, 1005)):
                file_block = file_reader.block(*pair)
                database_block = database.block(*pair)
                self.assertEqual((file_block.count, file_block.length), (database_block.count, database_block.length))
                self.assertEqual(list(file_reader.connections(*pair)), list(database.connections(*pair)))
        forward = database.block(1030, 1019)
        summary = TransferGraphDirection.objects.get(pk=forward.direction_id)
        self.assertGreater(summary.TGDR_BYTE_COUNT, forward.length)

    def test_incompatible_existing_result_cannot_leave_a_resumable_membership(self):
        original = self.prepare().apply()
        rows = [row.copy() for row in self.ordered]
        rows[0][6] = 1.0
        inconsistent = self.prepare(self.make_artifact(rows=rows))
        for _ in range(2):
            with self.assertRaisesMessage(ValueError, "connections differ"):
                inconsistent.apply()
            draft = TransferGraphRevision.objects.exclude(pk=original["database_revision_id"]).get()
            self.assertEqual(draft.TGRV_STATE, TransferGraphRevision.State.BUILDING)
            self.assertFalse(draft.pair_memberships.filter(
                TGMP_LOW__TGVS_VARIANT_ID=1019,
                TGMP_HIGH__TGVS_VARIANT_ID=1030,
            ).exists())
        self.assertEqual(TransferGraphConnection.objects.count(), 6)

    def test_direct_one_and_two_transfer_journeys_match_with_full_precision(self):
        artifact = self.prepare()
        report = artifact.apply()
        reader = PostgreSQLConnectionGraphReader(report["database_revision_id"])
        for destination, sequence in (
            ((123.917, 10.310), [1030]),
            ((123.915, 10.317), [1030, 1019]),
            ((123.925, 10.320), [1030, 1019, 1005]),
        ):
            with self.subTest(sequence=sequence):
                point = Point(*destination, srid=4326)
                options = {"depth": len(sequence) - 1}
                expected, file_progress = self.search(artifact.reader, point, **options)
                actual, db_progress = self.search(reader, point, **options)
                self.assertEqual(actual, expected)
                self.assertEqual([leg.variant_id for leg in actual[0].ride_legs], sequence)
                self.assertEqual(db_progress, file_progress)

    def test_rounding_neighbors_keep_evidence_precedence_at_both_bounds(self):
        rows = [row.copy() for row in self.ordered]
        rows[1][-1] = TransferValidationStatus.PEDESTRIAN_VALIDATED.value
        rows[2][-1] = TransferValidationStatus.NON_WALKABLE.value
        artifact = self.prepare(self.make_artifact(rows=rows))
        report = artifact.apply()
        reader = PostgreSQLConnectionGraphReader(report["database_revision_id"])
        bounds = {
            "earliest_alighting": 0.5 + 5e-15,
            "latest_boarding": self.second_boarding - 5e-15,
        }
        expected = list(artifact.reader.connections(1030, 1019, **bounds))
        self.assertEqual(list(reader.connections(1030, 1019, **bounds)), expected)
        self.assertEqual(len(expected), 2)
        self.assertEqual(expected[1].validation_status, TransferValidationStatus.NON_WALKABLE)
        destination = Point(123.915, 10.317, srid=4326)
        journeys, progress = self.search(reader, destination, depth=1)
        self.assertEqual((journeys, progress), self.search(artifact.reader, destination, depth=1))
        self.assertEqual([journey.transfers[0].alighting_position.fraction for journey in journeys], [0.75])

    def test_record_and_byte_budget_exhaustion_report_identical_coverage(self):
        artifact = self.prepare()
        report = artifact.apply()
        reader = PostgreSQLConnectionGraphReader(report["database_revision_id"])
        destination = Point(123.925, 10.320, srid=4326)
        _, baseline = self.search(artifact.reader, destination)
        for limit, cap in (
            ("MAX_CONNECTION_RECORDS", baseline.directional.connection_records_read),
            ("MAX_CONNECTION_BYTES", baseline.directional.connection_bytes_read),
        ):
            for amount in (cap, cap - 1):
                with self.subTest(limit=limit, amount=amount), patch(
                    f"apps.transit.services.coordinate_journey_service.{limit}",
                    amount,
                ):
                    expected = self.search(artifact.reader, destination)
                    self.assertEqual(self.search(reader, destination), expected)
                    reason = None if amount == cap else "connection_budget"
                    self.assertEqual(expected[1].incomplete_reason, reason)

    def test_same_code_directions_are_absent_and_empty_pairs_are_explicit(self):
        codes = {**self.codes, 3: "A"}
        JeepneyRouteVariant.objects.filter(pk=1005).update(JRT_ID=JeepneyRoute.objects.get(JRT_CODE="A"))
        artifact = self.prepare(self.make_artifact(codes=codes))
        report = artifact.apply()
        reader = PostgreSQLConnectionGraphReader(report["database_revision_id"])
        with self.assertRaises(KeyError):
            reader.block(1030, 1005)
        self.assertEqual(reader.block(1005, 1019).count, 0)
        self.assertEqual(list(reader.connections(1005, 1019)), [])
        with self.assertRaisesMessage(ValueError, "does not match"):
            reader.validate_network(route_geometries=self.managed_routes, route_codes=self.managed_codes)

    def test_missing_corrupted_incompatible_and_ambiguous_input_is_rejected(self):
        metadata = inventory_metadata()
        with self.assertRaisesMessage(ValueError, "sources are incompatible"):
            self.prepare(self.make_artifact(metadata={**metadata, "discovery_source": "c" * 64}))
        with self.assertRaisesMessage(ValueError, "version"):
            self.prepare(self.make_artifact(metadata={**metadata, "spatial_version": "different"}))
        path = self.verified_artifact / "graph.jsonl"
        original = path.read_bytes()
        path.write_bytes(b"X" + original[1:])
        with self.assertRaisesMessage(ValueError, "checksum"):
            self.prepare()
        path.write_bytes(original)
        index_path = self.verified_artifact / "graph.pair-index"
        index = index_path.read_bytes()
        index_path.write_bytes(b"{}")
        with self.assertRaisesMessage(ValueError, "checksum"):
            self.prepare()
        index_path.unlink()
        with self.assertRaises(FileNotFoundError):
            self.prepare()
        index_path.write_bytes(index)
        JeepneyRouteVariant.objects.filter(pk=1005).delete()
        with self.assertRaisesMessage(ValueError, "no unique managed match"):
            self.prepare()
        variant = JeepneyRouteVariant.objects.get(pk=1030)
        JeepneyRouteVariant.objects.create(
            JRT_ID=variant.JRT_ID,
            JRV_ORIGIN_ID=variant.JRV_DESTINATION_ID,
            JRV_DESTINATION_ID=variant.JRV_ORIGIN_ID,
            JRV_GEOMETRY=variant.JRV_GEOMETRY,
        )
        with self.assertRaisesMessage(ValueError, "no unique managed match"):
            self.prepare()
        self.assertFalse(TransferGraphRevision.objects.exists())

    def test_legacy_sources_are_audited_and_never_relabelled_as_current(self):
        current = inventory_metadata()
        legacy = {
            **current,
            "discovery_source": LEGACY_DISCOVERY,
            "matching_source": LEGACY_MATCHING,
            "builder_source": "c58e79145505427e526f3b8b65c3abbeea605d045aa972a80b8be9335793d2f1",
        }
        del legacy["pair_builder_source"]
        producer, fingerprint = artifact_discovery_profile(legacy, legacy["spatial_version"])
        self.assertEqual(producer, "reviewed_pre_extraction")
        self.assertNotEqual(fingerprint, artifact_discovery_profile(current, current["spatial_version"])[1])

    def test_pair_failure_rolls_back_batches_and_leaves_the_revision_inactive(self):
        rows = [row.copy() for row in self.ordered]
        rows[3][3] = Point(0, 0, srid=4326).ewkt
        artifact = self.prepare(self.make_artifact(rows=rows))
        with self.assertRaisesMessage(ValidationError, "ordered route position"):
            artifact.preview()
        self.assertFalse(TransferGraphRevision.objects.exists())
        with patch("apps.transit.services.transfer_graph_storage_service.CONNECTION_INSERT_BATCH_SIZE", 1):
            with self.assertRaises(ValidationError):
                artifact.apply()
        self.assertFalse(TransferGraphPairResult.objects.filter(
            TGPR_LOW_VARIANT_ID=1019,
            TGPR_HIGH_VARIANT_ID=1030,
        ).exists())
        self.assertEqual(TransferGraphRevision.objects.get().TGRV_STATE, TransferGraphRevision.State.BUILDING)

    def test_failed_pair_can_resume_and_inventory_change_prevents_sealing(self):
        artifact = self.prepare()
        partial = artifact.apply(maximum_pairs=1)
        draft = TransferGraphRevision.objects.get(pk=partial["database_revision_id"])
        membership = TransferGraphStorageService.link_pair(
            revision_id=draft.pk,
            first_variant_id=1005,
            second_variant_id=1030,
            artifact_byte_costs=(0, 0),
        )
        pair = membership.TGPR_ID
        TransferGraphDirection.objects.create(TGPR_ID=pair, TGDR_REVERSED=False)
        pair.TGPR_STATE = TransferGraphPairResult.State.FAILED
        pair.save(update_fields=["TGPR_STATE"])
        TransitPoint.objects.filter(TRPT_NAME="Origin A").update(TRPT_NAME="Changed during import")
        with self.assertRaisesMessage(ValueError, "inventory changed"):
            artifact.apply()
        draft.refresh_from_db()
        self.assertEqual(draft.TGRV_STATE, TransferGraphRevision.State.BUILDING)
        pair.refresh_from_db()
        self.assertEqual(pair.TGPR_STATE, TransferGraphPairResult.State.EMPTY)
        self.assertEqual(pair.directions.count(), 2)
        self.assertFalse(TransferGraphActiveRevision.objects.exists())

    def test_bounded_fixture_queries_and_available_index_paths(self):
        report = self.prepare().apply()
        revision_id = report["database_revision_id"]
        with self.assertNumQueries(3):
            reader = PostgreSQLConnectionGraphReader(revision_id)
        with self.assertNumQueries(0):
            self.assertTrue(list(reader.nonempty_pairs()))
            block = reader.block(1030, 1019)
            self.assertEqual(list(reader.connections(1030, 1005)), [])
        with self.assertNumQueries(1):
            self.assertEqual(len(list(reader.connections(1030, 1019))), block.count)

        default_adjacency = directed_summaries(revision_id).explain()
        default_block = ordered_connections(block.direction_id, alighting_bound=0.5).explain()
        with transaction.atomic(), connection.cursor() as cursor:
            cursor.execute("SET LOCAL enable_seqscan = off")
            adjacency_plan = directed_summaries(revision_id).explain()
            connection_plan = ordered_connections(block.direction_id, alighting_bound=0.5).explain()
            cursor.execute("SET LOCAL enable_seqscan = on")
        self.assertIn("tgmp_revision_pair_unique", adjacency_plan)
        self.assertIn("tgdr_pair_direction_unique", adjacency_plan)
        self.assertIn("tgco_direction_positions_unique", connection_plan)
        for name, plan in (("adjacency", default_adjacency), ("bounded block", default_block)):
            scans = [line.strip() for line in plan.splitlines() if "Scan" in line]
            print(f"\nDefault fixture {name} scans: {scans}")

        startup = []
        reads = []
        for _ in range(20):
            started = perf_counter()
            reader = PostgreSQLConnectionGraphReader(revision_id)
            startup.append(perf_counter() - started)
            started = perf_counter()
            list(reader.connections(1030, 1019))
            reads.append(perf_counter() - started)
        print(f"\nGraph fixture medians: open={median(startup) * 1_000:.2f} ms; four-edge block={median(reads) * 1_000:.2f} ms")


class ConcurrentArtifactTests(ArtifactFixture, TransactionTestCase):
    """Use independent database sessions for duplicate import contention."""

    def test_second_importer_cannot_start_the_same_revision(self):
        artifact = self.prepare()

        def compete():
            """Attempt the same apply from a separate PostgreSQL session."""
            try:
                return self.prepare().apply()
            finally:
                connection.close()

        with _import_lock(artifact.source_key), ThreadPoolExecutor(max_workers=1) as executor:
            competing = executor.submit(compete)
            with self.assertRaisesMessage(ValueError, "already running"):
                competing.result(timeout=15)
        self.assertFalse(TransferGraphRevision.objects.exists())
        self.assertEqual(artifact.apply()["status"], "sealed")
        self.assertEqual(TransferGraphRevision.objects.count(), 1)


@override_settings(
    DEBUG=True,
    EXPERIMENTAL_ITINERARIES_ENABLED=True,
    EXPERIMENTAL_ITINERARY_ACCESS_EVIDENCE="[]",
    EXPERIMENTAL_ITINERARY_ROUTE_EVIDENCE="[]",
)
class PostgreSQLArtifactItineraryTests(TestCase):
    """Inject the reader into authenticated itinerary requests through the existing boundary."""

    _user = itinerary_fixtures.ExperimentalItineraryViewTests._user
    _variant = itinerary_fixtures.ExperimentalItineraryViewTests._variant
    _mapped_walk = itinerary_fixtures.ExperimentalItineraryViewTests._mapped_walk
    _search = itinerary_fixtures.ExperimentalItineraryViewTests._search
    _detail = itinerary_fixtures.ExperimentalItineraryViewTests._detail

    def test_explorer_and_merchant_get_equivalent_signed_selections_and_details(self):
        itinerary_fixtures.ExperimentalItineraryViewTests.setUp(self)
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        routes = {
            artifact_id: variant.JRV_GEOMETRY
            for artifact_id, variant in enumerate(reversed(self.variants), start=1)
        }
        codes = {1: "C", 2: "B", 3: "A"}
        rows = [
            [source, target, 1.0, routes[source][-1], 0.0, routes[target][0], 0.0, "provisional"]
            for source, target in ((3, 2), (2, 1))
        ]
        for row in rows:
            row[3] = Point(*row[3], srid=4326).ewkt
            row[5] = Point(*row[5], srid=4326).ewkt
        directory, _ = write_fixture(
            Path(temporary.name),
            routes,
            codes,
            rows,
            inventory_metadata=inventory_metadata(),
        )
        DevelopmentConnectionGraphIndex.publish(directory)
        index = DevelopmentConnectionGraphIndex(directory)
        artifact = TransferGraphArtifactImport(
            directory=directory,
            confirmation=str(connection.settings_dict["NAME"]),
            expected_sha256=index.graph_sha256,
        )
        report = artifact.apply()
        database = PostgreSQLConnectionGraphReader(report["database_revision_id"])

        for role in (itinerary_fixtures.User.UserRole.EXPLORER, itinerary_fixtures.User.UserRole.MERCHANT):
            self.client.force_authenticate(self._user(role=role))
            results = []
            for reader in (artifact.reader, database):
                with patch.object(experimental_itinerary_service, "experimental_connection_index", return_value=reader):
                    response = self._search()
                    self.assertEqual(response.status_code, 200, response.data)
                    search = response.data["data"]
                    self.assertEqual(search["options"][0]["route_sequence"], ["A", "B", "C"])
                    token = search["options"][0]["selection"]
                    detail = self._detail(token)
                    self.assertEqual(detail.status_code, 200, detail.data)
                    for option in search["options"]:
                        option["selection"] = signing.loads(
                            option["selection"],
                            salt=experimental_itinerary_service.SELECTION_SALT,
                        )
                    results.append((search, detail.data["data"]))
            self.assertEqual(results[0], results[1])
