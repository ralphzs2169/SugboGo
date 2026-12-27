"""Verify the authorized command stages one create-only batch on isolated PostGIS."""

import copy
import hashlib
import json
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from django.contrib.gis.geos import Point
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import connection
from django.test import TransactionTestCase, override_settings
from rest_framework.exceptions import PermissionDenied
from rest_framework.test import APIClient

from apps.transit.management.commands.import_approved_transit import Command
from apps.transit.management.commands.import_local_draft_transit import Command as LocalDraftCommand
from apps.transit.models import TransitPoint
from apps.transit.services import transfer_graph_job_service as jobs
from apps.transit.services.development_04l_import_service import Development04LImportService
from apps.transit.services.development_transit_seed_service import DevelopmentTransitSeedService
from apps.transit.services.route_connection_pair_builder import build_route_connection_pair
from apps.transit.services.route_connection_service import RouteConnectionBudgetExceeded
from apps.transit.services.tests.test_transit_seed_service import reviewed_fixture
from apps.transit.services.tests.test_transfer_graph_publication import PAIR_BUILDER, PublicationFixture
from apps.transit.services.transit_seed_service import TransitSeedService
from apps.transit.transfer_graph_models import TransferGraphPublication
from apps.users.models import User


@override_settings(
    DEBUG=False,
    TRANSIT_GRAPH_PUBLICATION_ENABLED=True,
    EXPERIMENTAL_ITINERARY_PRODUCTION_GRAPH_ENABLED=False,
    EXPERIMENTAL_ITINERARY_DEVELOPMENT_GRAPH_ENABLED=False,
)
class StagedApprovedImportTests(PublicationFixture, TransactionTestCase):
    def setUp(self):
        super().setUp()
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name)
        self.payload = reviewed_fixture()
        for record in self.payload["points"]:
            record["latitude"] = 10.312
        first = self.payload["routes"][0]
        for coordinate in first["variants"][0]["geometry"]:
            coordinate["latitude"] = 10.312
        second = copy.deepcopy(first)
        second["code"] = "TEST-2"
        second["variants"][0]["key"] = "second-direction"
        second["variants"][0]["point_keys"] = ["a2", "b2", "c2"]
        for coordinate in second["variants"][0]["geometry"]:
            coordinate["latitude"] = 10.313
        other_points = [
            {**point, "key": point["key"] + "2", "name": point["name"] + "2", "latitude": 10.313}
            for point in self.payload["points"]
        ]
        self.payload["points"].extend(other_points)
        self.payload["routes"].append(second)
        self.write_dataset()

    def write_dataset(self):
        """Pin the command arguments to exact fixture bytes and the disposable database."""
        path = self.path / "batch.json"
        raw = json.dumps(self.payload).encode()
        path.write_bytes(raw)
        self.options = {
            "dataset": str(path),
            "dataset_sha256": hashlib.sha256(raw).hexdigest(),
            "expected_variants": 2,
            "confirm_database": str(connection.settings_dict["NAME"]),
            "confirm_host": connection.settings_dict["HOST"],
            "confirm_port": str(connection.settings_dict["PORT"] or 5432),
        }

    def preview_seed(self):
        output = StringIO()
        call_command("import_approved_transit", stdout=output, **self.options)
        return json.loads(output.getvalue())

    def apply_seed(self, preview):
        output = StringIO()
        with patch.object(Command, "verify_backup", return_value={"restore_verified": True}) as verify:
            call_command(
                "import_approved_transit",
                stdout=output,
                apply=True,
                approval_reference="fixture-approval",
                confirm_plan_sha256=preview["plan_sha256"],
                backup_file="isolated-test-only",
                backup_manifest="isolated-test-only",
                receipt=str(self.path / f"{uuid4()}.json"),
                **self.options,
            )
        verify.assert_called_once()
        return json.loads(output.getvalue())

    @staticmethod
    def sequences():
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT sequencename, last_value FROM pg_sequences WHERE schemaname = current_schema() ORDER BY 1",
            )
            return cursor.fetchall()

    def test_read_only_preview_and_single_batch_replay_with_actual_pair_counts(self):
        sequences = self.sequences()
        preview = self.preview_seed()
        self.assertEqual(preview["expected_base_revision_id"], self.base.pk)
        self.assertFalse(preview["applied"])
        self.assertEqual(self.sequences(), sequences)
        self.assert_unpublished()
        self.assertFalse(TransferGraphPublication.objects.exists())
        self.dispatch.assert_not_called()

        accepted = self.apply_seed(preview)
        self.assertEqual(accepted["status"], "accepted")
        self.assertFalse(accepted["applied"])
        job_id = accepted["publication_job"]["id"]
        self.assertEqual(self.apply_seed(preview)["publication_job"]["id"], job_id)
        self.assert_unpublished()
        admin = User.objects.create_user(
            email="competing-admin@example.com",
            USER_FNAME="Fixture",
            USER_LNAME="Admin",
            USER_ROLE=User.UserRole.ADMIN,
            USER_STATUS=User.UserStatus.ACTIVE,
        )
        client = APIClient()
        client.force_authenticate(admin)
        rejected = client.post(
            "/api/admin/transit/routes/",
            {"code": "OTHER"},
            format="json",
            HTTP_X_TRANSIT_BASE_REVISION=str(self.base.pk),
            HTTP_IDEMPOTENCY_KEY=str(uuid4()),
        )
        self.assertEqual(rejected.status_code, 409)
        self.assertEqual(rejected.data["code"], "TRANSIT_PUBLICATION_OUTSTANDING")

        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            self.assertEqual(jobs.process(job_id), jobs.State.PENDING)
            self.assertEqual(jobs.process(job_id), jobs.State.PUBLISHED)
            replay = self.apply_seed(preview)
            unchanged = self.apply_seed(self.preview_seed())
        pairs = [call.kwargs["variant_pair"] for call in discovery.call_args_list]
        self.assertEqual(len(set(pairs)), 5)
        self.assertEqual(len(pairs), 5)
        self.assertEqual(replay["status"], "published")
        self.assertTrue(replay["applied"])
        self.assertEqual(replay["publication_job"]["id"], job_id)
        self.assertEqual(replay["publication_job"]["calculated_pairs"], 5)
        self.assertEqual(replay["publication_job"]["reused_pairs"], 1)
        self.assertEqual(unchanged["status"], "unchanged")
        self.assertIsNone(unchanged["publication_job"])
        self.assertEqual(TransferGraphPublication.objects.count(), 1)

    def test_reviewed_plan_rejects_new_inventory_and_existing_conflicts(self):
        preview = self.preview_seed()
        TransitPoint.objects.create(TRPT_NAME="Independent point", TRPT_POINT=Point(123.95, 10.4, srid=4326))
        with self.assertRaisesMessage(CommandError, "The plan changed"):
            self.apply_seed(preview)
        self.assertFalse(TransferGraphPublication.objects.exists())

        point = self.payload["points"][0]
        TransitPoint.objects.create(
            TRPT_NAME="Conflicting published point name",
            TRPT_POINT=Point(point["longitude"], point["latitude"], srid=4326),
        )
        with self.assertRaisesMessage(CommandError, "existing point name/coordinates conflict"):
            self.preview_seed()

    def test_calculation_failure_keeps_all_seed_changes_unpublished(self):
        accepted = self.apply_seed(self.preview_seed())
        job_id = accepted["publication_job"]["id"]
        with patch(PAIR_BUILDER, side_effect=RouteConnectionBudgetExceeded()):
            self.assertEqual(jobs.process(job_id), jobs.State.PENDING)
        self.assert_unpublished()
        report = TransferGraphPublication.objects.get(pk=job_id)
        self.assertEqual(report.TGPU_ERROR, "pair_failed")
        self.assertEqual(report.TGPU_PAIR_DONE, 1)
        self.assertIsNone(report.TGPU_PAIR_CALCULATED)

    def test_single_import_calculates_only_its_incident_pairs(self):
        self.payload["routes"].pop()
        self.payload["points"] = self.payload["points"][:3]
        self.write_dataset()
        self.options["expected_variants"] = 1
        accepted = self.apply_seed(self.preview_seed())
        job_id = accepted["publication_job"]["id"]
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            self.assertEqual(jobs.process(job_id), jobs.State.PUBLISHED)
        pairs = {
            call.kwargs["variant_pair"]
            for call in discovery.call_args_list
        }
        self.assertEqual(discovery.call_count, 2)
        self.assertNotIn(tuple(sorted((self.a.pk, self.b.pk))), pairs)
        job = TransferGraphPublication.objects.get(pk=job_id)
        self.assertEqual((job.TGPU_PAIR_REUSED, job.TGPU_PAIR_CALCULATED), (1, 2))

    def test_maintenance_cannot_write_the_published_network(self):
        with self.assertRaises(PermissionDenied):
            TransitSeedService._apply({}, connection.settings_dict["NAME"])
        with self.assertRaises(PermissionDenied):
            DevelopmentTransitSeedService._seed(connection.settings_dict["NAME"])
        with self.assertRaises(PermissionDenied):
            Development04LImportService.apply({}, {})
        self.assert_unpublished()

    def test_draft_apply_fails_before_reading_sources_or_creating_a_backup(self):
        backup = self.path / "backup"
        with patch.object(LocalDraftCommand, "_confirm"):
            with self.assertRaisesMessage(CommandError, "This write path is unavailable"):
                call_command(
                    "import_local_draft_transit",
                    dataset=str(self.path / "unread-source.json"),
                    confirm_database=connection.settings_dict["NAME"],
                    backup_directory=str(backup),
                    apply=True,
                )
        self.assertFalse(backup.exists())
        self.assert_unpublished()

    def test_staged_admin_change_blocks_a_distinct_approved_seed_batch(self):
        preview = self.preview_seed()
        accepted = self.submit({"routes": [{"id": "admin-route", "code": "ADMIN"}]})
        with self.assertRaisesMessage(CommandError, "A distinct transit publication is already outstanding"):
            self.apply_seed(preview)
        self.assertEqual(TransferGraphPublication.objects.get().pk, accepted)
        self.assert_unpublished()
