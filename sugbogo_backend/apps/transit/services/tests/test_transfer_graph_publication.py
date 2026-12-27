"""Exercise durable staging, retries and atomic network reads on isolated PostGIS."""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Event
from time import monotonic, sleep
from unittest.mock import patch

from celery import Celery
from celery.contrib.testing.worker import start_worker
from django.contrib.gis.geos import LineString, Point
from django.db import DatabaseError, IntegrityError, connections, transaction
from django.test import TransactionTestCase, override_settings
from django.utils import timezone
from kombu.exceptions import OperationalError
from rest_framework.exceptions import PermissionDenied, ValidationError

from apps.explorer_operations.explore_businesses.services.experimental_itinerary_service import (
    ExperimentalItineraryService,
    StaleItinerary,
)
from apps.transit import tasks
from apps.transit.services import transfer_graph_job_service as jobs
from apps.transit.services import transfer_graph_publication_service as publications
from apps.transit.services.coordinate_journey_service import CoordinateJourneyService
from apps.transit.services.direct_journey_map_service import DirectJourneyMapService
from apps.transit.services.direct_journey_service import DirectJourneyService
from apps.transit.services.incremental_transfer_graph_service import IncrementalTransferGraph
from apps.transit.services.native_transfer_graph_service import NativeTransferGraphService
from apps.transit.services.published_transit_read import PublishedTransitRead
from apps.transit.services.route_connection_pair_builder import build_route_connection_pair
from apps.transit.services.route_connection_service import RouteConnectionBudgetExceeded
from apps.transit.services.staged_transit_network import current_network, graph_inventory
from apps.transit.services.transfer_graph_storage_service import TransferGraphStorageService
from apps.transit.transfer_graph_models import (
    TransferGraphActiveRevision,
    TransferGraphBuild,
    TransferGraphConnection,
    TransferGraphPublication,
    TransferGraphRevision,
)
from apps.transit.models import JeepneyRoute, JeepneyRouteVariant, RouteTransitPoint, TransitPoint
from config import celery_app


PAIR_BUILDER = "apps.transit.services.native_transfer_graph_service.build_route_connection_pair"
DISCOVERY_VERSION = "apps.transit.services.transfer_graph_storage_service.DISCOVERY_STORAGE_VERSION"


class PublicationFixture:
    """Build a small complete network and isolate publication task delivery."""

    def setUp(self):
        broker = patch.object(tasks.process_transfer_graph_publication, "apply_async")
        self.dispatch = broker.start()
        self.addCleanup(broker.stop)
        self.a = self.make_direction("A", ((123.900, 10.310), (123.904, 10.310)))
        self.b = self.make_direction("B", ((123.902, 10.308), (123.902, 10.314)))
        self.base = TransferGraphStorageService.create_revision(logical_byte_budget=True)
        for direction in graph_inventory(current_network()).directions:
            TransferGraphStorageService.add_snapshot(
                revision_id=self.base.pk,
                variant_id=direction.variant_id,
                route_id=direction.route_id,
                route_code=direction.route_code,
                geometry=direction.geometry,
                origin_name=direction.origin_name,
                destination_name=direction.destination_name,
            )
        NativeTransferGraphService.store_pair(
            revision_id=self.base.pk,
            first_variant_id=self.a.pk,
            second_variant_id=self.b.pk,
        )
        TransferGraphStorageService.seal_revision(self.base.pk)
        TransferGraphActiveRevision.objects.create(TGRV_ID=self.base)
        self.before = current_network()

    @staticmethod
    def make_direction(code, coords):
        route = JeepneyRoute.objects.create(JRT_CODE=code)
        stops = [
            TransitPoint.objects.create(TRPT_NAME=f"{code} stop {index}", TRPT_POINT=Point(*xy, srid=4326))
            for index, xy in enumerate(coords)
        ]
        direction = JeepneyRouteVariant.objects.create(
            JRT_ID=route,
            JRV_GEOMETRY=LineString(*coords, srid=4326),
            JRV_ORIGIN_ID=stops[0],
            JRV_DESTINATION_ID=stops[-1],
        )
        RouteTransitPoint.objects.bulk_create([
            RouteTransitPoint(JRV_ID=direction, TRPT_ID=point, RVTP_SEQUENCE=index)
            for index, point in enumerate(stops, start=1)
        ])
        return direction

    @staticmethod
    def additions(*codes):
        changes = {"routes": [], "points": [], "directions": []}
        for index, code in enumerate(codes):
            start = 10.311 + index * 0.001
            geometry = f"SRID=4326;LINESTRING(123.901 {start},123.906 {start})"
            changes["routes"].append({"id": code, "code": code})
            changes["points"].extend([
                {"id": f"{code}-a", "name": f"{code} origin", "geometry": f"SRID=4326;POINT(123.901 {start})"},
                {"id": f"{code}-b", "name": f"{code} destination", "geometry": f"SRID=4326;POINT(123.906 {start})"},
            ])
            changes["directions"].append({
                "id": code,
                "route_id": code,
                "geometry": geometry,
                "point_ids": [f"{code}-a", f"{code}-b"],
            })
        return changes

    def submit(self, changes, *, base=None, reference="fixture", kind="admin"):
        report = publications.submit(
            expected_base_id=base or self.base.pk,
            mutations=changes,
            source={"kind": kind, "reference": reference},
        )
        return report["id"]

    @staticmethod
    def active_id():
        return TransferGraphActiveRevision.objects.get(pk=1).TGRV_ID_id

    @staticmethod
    def make_due(job_id):
        TransferGraphPublication.objects.filter(pk=job_id).update(
            TGPU_DUE_AT=timezone.now() - timedelta(seconds=10),
        )

    def assert_unpublished(self):
        self.assertEqual(current_network(), self.before)
        self.assertEqual(self.active_id(), self.base.pk)


@override_settings(
    TRANSIT_GRAPH_PUBLICATION_ENABLED=True,
    EXPERIMENTAL_ITINERARY_DEVELOPMENT_GRAPH_ENABLED=False,
    EXPERIMENTAL_ITINERARY_PRODUCTION_GRAPH_ENABLED=False,
    EXPERIMENTAL_ITINERARY_ROUTE_EVIDENCE="[]",
    EXPERIMENTAL_ITINERARY_ACCESS_EVIDENCE="[]",
)
class TransferGraphPublicationTests(PublicationFixture, TransactionTestCase):
    def ready(self, job_id):
        owner = jobs.claim(job_id)
        generator = IncrementalTransferGraph(
            base_revision_id=owner.TGPU_BASE_id,
            target=graph_inventory(owner.TGPU_NETWORK),
            planning_epoch=owner.TGPU_BUILD_EPOCH,
        )
        report = generator.build()
        jobs._record_stage(job_id, owner.TGPU_TOKEN, report)
        return owner.TGPU_TOKEN, report

    def test_staging_and_atomic_publication_keep_reserved_managed_ids(self):
        changes = self.additions("C")
        job_id = self.submit(changes, kind="approved_seed")
        self.assertEqual(self.submit(changes, kind="approved_seed"), job_id)
        self.assert_unpublished()
        job = TransferGraphPublication.objects.get(pk=job_id)
        self.assertEqual(job.TGPU_STATE, jobs.State.PENDING)
        self.assertEqual(publications.status(job_id)["total_pairs"], 3)
        self.assertEqual(len(job.TGPU_MUTATIONS["directions"]["write"]), 1)
        self.dispatch.assert_called_once_with(args=[job_id], retry=False)
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            self.assertEqual(tasks.process_transfer_graph_publication.run(job_id), jobs.State.PUBLISHED)
            self.assertEqual(tasks.process_transfer_graph_publication.run(job_id), "unclaimed")
        self.assertEqual(discovery.call_count, 2)
        job.refresh_from_db()
        self.assertEqual(current_network(), job.TGPU_NETWORK)
        self.assertEqual(self.active_id(), job.TGPU_TARGET_id)
        self.assertEqual(publications.status(job_id)["completed_pairs"], 3)
        self.assertTrue(TransferGraphRevision.objects.filter(pk=self.base.pk, TGRV_STATE="sealed").exists())
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                TransferGraphPublication.objects.filter(pk=job_id).update(TGPU_NETWORK={})

    def test_batch_geometry_change_deletion_and_valid_code_swap(self):
        base_pair = self.base.pair_memberships.get().TGPR_ID_id
        geometry = "SRID=4326;LINESTRING(123.900 10.310,123.902 10.3101,123.904 10.310)"
        changes = {
            "routes": [
                {"id": self.a.JRT_ID_id, "code": "B"},
                {"id": self.b.JRT_ID_id, "code": "A"},
            ],
            "directions": [
                {"id": self.b.pk, "delete": True},
                {
                    "id": self.a.pk,
                    "route_id": self.a.JRT_ID_id,
                    "geometry": geometry,
                    "point_ids": [self.a.JRV_ORIGIN_ID_id, self.a.JRV_DESTINATION_ID_id],
                },
            ],
        }
        job_id = self.submit(changes)
        self.assert_unpublished()
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            self.assertEqual(jobs.process(job_id), jobs.State.PUBLISHED)
        discovery.assert_not_called()
        self.assertFalse(JeepneyRouteVariant.objects.filter(pk=self.b.pk).exists())
        self.a.refresh_from_db()
        self.assertEqual(self.a.JRV_GEOMETRY.num_points, 3)
        self.assertEqual(self.a.JRT_ID.JRT_CODE, "B")
        self.assertEqual(self.base.pair_memberships.get().TGPR_ID_id, base_pair)

    def test_metadata_only_and_no_op_preserve_memberships_and_connection_rows(self):
        original = list(self.a.route_transit_points.values_list("pk", flat=True))
        edges = TransferGraphConnection.objects.count()
        point = self.a.JRV_ORIGIN_ID
        changes = {"points": [{"id": point.pk, "name": "New label", "geometry": point.TRPT_POINT.ewkt}]}
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            unchanged = self.submit({})
            self.assertEqual(publications.status(unchanged)["state"], jobs.State.PUBLISHED)
            self.assertEqual(self.active_id(), self.base.pk)
            job_id = self.submit(changes)
            self.assertEqual(jobs.process(job_id), jobs.State.PUBLISHED)
        discovery.assert_not_called()
        self.assertEqual(TransferGraphConnection.objects.count(), edges)
        self.assertEqual(list(self.a.route_transit_points.values_list("pk", flat=True)), original)
        point.refresh_from_db()
        self.assertEqual(point.TRPT_NAME, "New label")

    def test_broker_failure_after_commit_is_redispatched_by_recovery(self):
        def fail_dispatch(*, args, retry):
            self.assertFalse(transaction.get_connection().in_atomic_block)
            self.assertTrue(TransferGraphPublication.objects.filter(pk=args[0], TGPU_STATE="pending").exists())
            raise OperationalError("private broker endpoint")

        self.dispatch.side_effect = fail_dispatch
        with transaction.atomic():
            job_id = self.submit(self.additions("C"))
            self.dispatch.assert_not_called()
        self.assertEqual(publications.status(job_id)["state"], jobs.State.PENDING)
        self.dispatch.side_effect = None
        self.dispatch.reset_mock()
        self.assertEqual(tasks.recover_transfer_graph_publications.run(), 1)
        self.dispatch.assert_called_once_with(args=[job_id], retry=False)
        self.assertEqual(jobs.process(job_id), jobs.State.PUBLISHED)

    def test_worker_consumes_recovery_and_graph_messages_through_celery_memory_broker(self):
        app = Celery("transit_publication_test", set_as_current=False)
        app.conf.update(
            broker_read_url="memory://",
            broker_write_url="memory://",
            task_ignore_result=True,
            task_always_eager=False,
        )
        for broker_connection in (app.connection_for_read(), app.connection_for_write()):
            with broker_connection:
                self.assertEqual(broker_connection.transport.driver_type, "memory")
        processing = app.tasks[tasks.process_transfer_graph_publication.name]
        recovery = app.tasks[tasks.recover_transfer_graph_publications.name]
        # Stage with the normal test's suppressed delivery, then let workers redispatch and execute it.
        job_id = self.submit(self.additions("C"))
        self.assert_unpublished()
        try:
            with patch.object(tasks, "process_transfer_graph_publication", processing):
                with start_worker(app, pool="solo", queues=["celery", "transit_graph"], perform_ping_check=False):
                    recovery.apply_async(retry=False)
                    deadline = monotonic() + 20
                    while publications.status(job_id)["state"] != jobs.State.PUBLISHED:
                        if monotonic() >= deadline:
                            self.fail(f"Celery worker did not publish the queued job: {publications.status(job_id)}")
                        sleep(0.05)
        finally:
            celery_app.set_default()
            celery_app.set_current()
        self.assertEqual(self.active_id(), publications.status(job_id)["target_revision_id"])

    def test_lease_expiration_recovers_a_committed_draft_and_fences_stale_worker(self):
        job_id = self.submit(self.additions("C", "D"))
        owner = jobs.claim(job_id)
        self.assertIsNone(jobs.claim(job_id))
        generator = IncrementalTransferGraph(
            base_revision_id=self.base.pk,
            target=graph_inventory(owner.TGPU_NETWORK),
            planning_epoch=owner.TGPU_BUILD_EPOCH,
        )
        partial = generator.build(maximum_pairs=2, check_owner=lambda: jobs.renew(job_id, owner.TGPU_TOKEN))
        self.assertEqual(partial["pending"], 4)
        TransferGraphPublication.objects.filter(pk=job_id).update(
            TGPU_LEASE_UNTIL=timezone.now() - timedelta(seconds=1),
        )
        self.assertEqual(jobs.recover(), 1)
        with self.assertRaises(publications.LostGraphJob):
            jobs.renew(job_id, owner.TGPU_TOKEN)
        with self.assertRaises(publications.LostGraphJob):
            publications.publish(job_id, owner.TGPU_TOKEN)
        self.assert_unpublished()
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            self.assertEqual(jobs.process(job_id), jobs.State.PUBLISHED)
        self.assertEqual(discovery.call_count, 4)
        self.assertEqual(self.active_id(), partial["revision_id"])
        self.assertEqual(TransferGraphBuild.objects.count(), 1)

    def test_pair_failure_is_bounded_sanitized_and_retriable_manually(self):
        job_id = self.submit(self.additions("C"))
        with patch(PAIR_BUILDER, side_effect=RouteConnectionBudgetExceeded()):
            for attempt in range(jobs.MAX_ATTEMPTS):
                self.make_due(job_id)
                jobs.process(job_id)
                self.assert_unpublished()
        report = publications.status(job_id)
        self.assertEqual(report["state"], jobs.State.FAILED)
        self.assertEqual(report["failure_code"], "pair_failed")
        self.assertEqual(report["completed_pairs"], 1)
        self.assertTrue(report["retryable"])
        self.assertEqual(jobs.retry(job_id)["state"], jobs.State.PENDING)
        self.assertEqual(jobs.process(job_id), jobs.State.PUBLISHED)

    def test_rollback_after_mutations_and_retry_ready_without_discovery(self):
        job_id = self.submit(self.additions("C"))
        apply = publications.apply_network_delta

        def fail_after_mutations(before, changes):
            apply(before, changes)
            self.assertEqual(JeepneyRouteVariant.objects.count(), 3)
            raise DatabaseError("private database error")

        with patch.object(publications, "apply_network_delta", side_effect=fail_after_mutations):
            self.assertEqual(jobs.process(job_id), jobs.State.READY)
        self.assert_unpublished()
        report = publications.status(job_id)
        self.assertEqual(report["failure_code"], "database_unavailable")
        self.assertNotIn("private", report["failure"])
        self.make_due(job_id)
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            self.assertEqual(jobs.process(job_id), jobs.State.PUBLISHED)
        discovery.assert_not_called()
        self.assertEqual(self.active_id(), report["target_revision_id"])

    def test_validation_rejects_invalid_stops_and_declines_concurrent_submissions(self):
        changes = self.additions("C")
        changes["directions"][0]["point_ids"].reverse()
        with self.assertRaises(ValidationError):
            self.submit(changes)
        self.assertFalse(TransferGraphPublication.objects.exists())
        entered = Event()

        def competing_submission():
            try:
                entered.set()
                return self.submit(self.additions("D"), reference="different")
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=1) as pool:
            with transaction.atomic():
                accepted = self.submit(self.additions("C"))
                second = pool.submit(competing_submission)
                self.assertTrue(entered.wait(10))
            with self.assertRaisesMessage(ValidationError, "already outstanding"):
                second.result(timeout=20)
        self.assertEqual(self.active_id(), self.base.pk)
        self.assertEqual(publications.status(accepted)["state"], jobs.State.PENDING)

    def test_two_publishers_cannot_commit_the_same_ready_owner_twice(self):
        job_id = self.submit(self.additions("C"))
        token, _ = self.ready(job_id)
        entered = Event()
        release = Event()
        apply = publications.apply_network_delta

        def paused_apply(before, changes):
            entered.set()
            if not release.wait(15):
                raise RuntimeError("Publication test barrier timed out.")
            return apply(before, changes)

        def publish():
            try:
                return publications.publish(job_id, token)
            finally:
                connections.close_all()

        with patch.object(publications, "apply_network_delta", side_effect=paused_apply):
            with ThreadPoolExecutor(max_workers=2) as pool:
                first = pool.submit(publish)
                try:
                    self.assertTrue(entered.wait(10))
                    second = pool.submit(publish)
                finally:
                    release.set()
                self.assertEqual(first.result(timeout=20), jobs.State.PUBLISHED)
                with self.assertRaises(publications.LostGraphJob):
                    second.result(timeout=20)

    def test_stale_pointer_and_delayed_job_cannot_supersede_a_newer_build(self):
        late_job = self.submit(self.additions("C"))
        operator_target = IncrementalTransferGraph(
            base_revision_id=self.base.pk,
            target=graph_inventory(self.before),
        ).build()["revision_id"]
        self.assertEqual(jobs.process(late_job), jobs.State.SUPERSEDED)
        self.assertEqual(TransferGraphBuild.objects.count(), 1)
        self.assert_unpublished()
        stale = self.submit(self.additions("D"), reference="old-base")
        TransferGraphActiveRevision.objects.filter(pk=1).update(TGRV_ID_id=operator_target)
        self.assertEqual(jobs.process(stale), "unclaimed")
        self.assertEqual(publications.status(stale)["state"], jobs.State.SUPERSEDED)
        self.assertEqual(current_network(), self.before)

    def test_late_legacy_stop_edit_refuses_publication_even_when_graph_inputs_unchanged(self):
        job_id = self.submit(self.additions("C"))
        TransitPoint.objects.create(
            TRPT_NAME="Independently added stop",
            TRPT_POINT=Point(123.98, 10.35, srid=4326),
        )
        current = current_network()
        self.assertEqual(jobs.process(job_id), jobs.State.SUPERSEDED)
        self.assertEqual(current_network(), current)
        self.assertEqual(self.active_id(), self.base.pk)

    def test_unsealed_and_incompatible_targets_leave_the_network_unpublished(self):
        job_id = self.submit(self.additions("C"))
        owner = jobs.claim(job_id)
        generator = IncrementalTransferGraph(
            base_revision_id=self.base.pk,
            target=graph_inventory(owner.TGPU_NETWORK),
        )
        partial = generator.build(maximum_pairs=1)
        with self.assertRaises(IntegrityError):
            jobs._record_stage(job_id, owner.TGPU_TOKEN, {**partial, "status": "sealed", "pending": 0})
        sealed = generator.build()
        jobs._record_stage(job_id, owner.TGPU_TOKEN, sealed)
        with patch(DISCOVERY_VERSION, 999):
            with self.assertRaises(publications.ChangedGraphProfile):
                publications.publish(job_id, owner.TGPU_TOKEN)
        self.assert_unpublished()

    def test_changed_profile_does_not_attach_another_jobs_progress(self):
        job_id = self.submit(self.additions("C"))
        staged = TransferGraphPublication.objects.get(pk=job_id)
        with patch(DISCOVERY_VERSION, 999):
            other = IncrementalTransferGraph(
                base_revision_id=self.base.pk,
                target=graph_inventory(staged.TGPU_NETWORK),
            ).build()
            self.assertEqual(other["status"], "sealed")
            self.assertEqual(jobs.process(job_id), jobs.State.FAILED)
        report = publications.status(job_id)
        self.assertEqual(report["failure_code"], "profile_changed")
        self.assertIsNone(report["target_revision_id"])
        self.assert_unpublished()

    def test_identical_inventory_recalculates_under_a_new_discovery_profile(self):
        with patch(DISCOVERY_VERSION, 999), patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            job_id = self.submit({})
            self.assertEqual(publications.status(job_id)["state"], jobs.State.PENDING)
            self.assertEqual(jobs.process(job_id), jobs.State.PUBLISHED)
        self.assertEqual(discovery.call_count, 1)
        self.assertEqual(current_network(), self.before)
        self.assertNotEqual(self.active_id(), self.base.pk)

    @staticmethod
    def journey_context():
        return patch.object(
            DirectJourneyService,
            "_get_destination_context",
            return_value=(Point(123.9038, 10.310, srid=4326), 10),
        )

    @staticmethod
    def search(network):
        return ExperimentalItineraryService.search(
            business_id=1,
            user_id=2,
            latitude=10.310,
            longitude=123.9002,
            max_transfers=1,
            published_network=network,
        )

    def test_search_spanning_commit_reads_only_its_pinned_revision(self):
        entered = Event()
        release = Event()
        search = CoordinateJourneyService.search
        pin = PublishedTransitRead.load()

        def paused_search(**kwargs):
            entered.set()
            if not release.wait(15):
                raise RuntimeError("Search test barrier timed out.")
            return search(**kwargs)

        def old_search():
            try:
                return self.search(pin)
            finally:
                connections.close_all()

        with self.journey_context(), patch.object(CoordinateJourneyService, "search", side_effect=paused_search):
            with ThreadPoolExecutor(max_workers=1) as pool:
                outstanding = pool.submit(old_search)
                try:
                    self.assertTrue(entered.wait(10))
                    job_id = self.submit({"routes": [{"id": self.a.JRT_ID_id, "code": "AX"}]})
                    self.assertEqual(jobs.process(job_id), jobs.State.PUBLISHED)
                finally:
                    release.set()
                older = outstanding.result(timeout=20)
        with self.journey_context():
            newer = self.search(PublishedTransitRead.load())
        self.assertEqual(older["coverage"]["graph_revision"], f"postgresql-{self.base.pk}")
        self.assertEqual(newer["coverage"]["graph_revision"], f"postgresql-{self.active_id()}")
        self.assertTrue(older["options"])
        self.assertTrue(newer["options"])

    def test_legacy_map_uses_one_snapshot_for_variant_and_stop_queries(self):
        stop = self.a.JRV_ORIGIN_ID
        entered = Event()
        release = Event()
        get_variant = DirectJourneyMapService._get_variant

        def pause_after_read(variant_id):
            variant = get_variant(variant_id)
            entered.set()
            if not release.wait(15):
                raise RuntimeError("Legacy map test barrier timed out.")
            return variant

        def map_query():
            try:
                return DirectJourneyMapService.get_map_guidance(
                    business_id=1,
                    route_variant_id=self.a.pk,
                    boarding_transit_point_id=stop.pk,
                    alighting_transit_point_id=self.a.JRV_DESTINATION_ID_id,
                )
            finally:
                connections.close_all()

        with self.journey_context():
            with patch.object(DirectJourneyMapService, "_get_variant", side_effect=pause_after_read):
                with ThreadPoolExecutor(max_workers=1) as pool:
                    pending = pool.submit(map_query)
                    try:
                        self.assertTrue(entered.wait(10))
                        job_id = self.submit(
                            {"points": [{"id": stop.pk, "name": "New A origin", "geometry": stop.TRPT_POINT.ewkt}]},
                        )
                        self.assertEqual(jobs.process(job_id), jobs.State.PUBLISHED)
                    finally:
                        release.set()
                    previous = pending.result(timeout=20)
            latest = map_query()
        self.assertEqual(previous["journey"]["boarding_transit_point"]["name"], stop.TRPT_NAME)
        self.assertEqual(latest["journey"]["boarding_transit_point"]["name"], "New A origin")

    def test_signed_selection_survives_unrelated_change_and_rejects_revised_route(self):
        with self.journey_context():
            initial = self.search(PublishedTransitRead.load())
            selection = initial["options"][0]["selection"]
            detail = ExperimentalItineraryService.detail
            original = detail(business_id=1, user_id=2, selection=selection)
            first = self.submit({"routes": [{"id": self.b.JRT_ID_id, "code": "BX"}]})
            self.assertEqual(jobs.process(first), jobs.State.PUBLISHED)
            unaffected = detail(business_id=1, user_id=2, selection=selection)
            self.assertEqual(original["rank"], unaffected["rank"])
            revised = self.submit(
                {"directions": [{
                    "id": self.a.pk,
                    "route_id": self.a.JRT_ID_id,
                    "geometry": "SRID=4326;LINESTRING(123.900 10.310,123.902 10.3101,123.904 10.310)",
                    "point_ids": [self.a.JRV_ORIGIN_ID_id, self.a.JRV_DESTINATION_ID_id],
                }]},
                base=self.active_id(),
                reference="revise-selected",
            )
            self.assertEqual(jobs.process(revised), jobs.State.PUBLISHED)
            with self.assertRaises(StaleItinerary):
                detail(business_id=1, user_id=2, selection=selection)
            replacement = self.search(PublishedTransitRead.load())["options"][0]["selection"]
            second = self.submit(
                {"directions": [{"id": self.a.pk, "delete": True}]},
                base=self.active_id(),
                reference="delete-selected",
            )
            self.assertEqual(jobs.process(second), jobs.State.PUBLISHED)
            with self.assertRaises(StaleItinerary):
                detail(business_id=1, user_id=2, selection=replacement)

    @override_settings(EXPERIMENTAL_ITINERARY_PRODUCTION_GRAPH_ENABLED=True)
    def test_file_graph_configuration_prevents_staging_and_worker_writes(self):
        with self.assertRaises(PermissionDenied):
            self.submit(self.additions("C"))
        self.assertEqual(jobs.process(1), "disabled")
        self.assertEqual(jobs.recover(), 0)
        self.assert_unpublished()
