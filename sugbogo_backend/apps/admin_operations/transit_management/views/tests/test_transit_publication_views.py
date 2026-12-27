"""Exercise the staged Admin API against a disposable published PostGIS network."""

from concurrent.futures import ThreadPoolExecutor
from threading import Event
from unittest.mock import patch
from uuid import uuid4

from django.db import DatabaseError, connections, transaction
from django.test import TransactionTestCase, override_settings
from rest_framework.exceptions import PermissionDenied
from rest_framework.test import APIClient

from apps.admin_operations.transit_management.services.jeepney_route_service import JeepneyRouteService
from apps.transit.models import JeepneyRoute, JeepneyRouteVariant, TransitPoint
from apps.transit.services import transfer_graph_job_service as jobs
from apps.transit.services import transfer_graph_publication_service as publications
from apps.transit.services.route_connection_pair_builder import build_route_connection_pair
from apps.transit.services.staged_transit_network import current_network
from apps.transit.services.tests.test_transfer_graph_publication import PAIR_BUILDER, PublicationFixture
from apps.transit.transfer_graph_models import TransferGraphPublication
from apps.users.models import User


ROOT = "/api/admin/transit/"


@override_settings(
    TRANSIT_GRAPH_PUBLICATION_ENABLED=True,
    EXPERIMENTAL_ITINERARY_DEVELOPMENT_GRAPH_ENABLED=False,
    EXPERIMENTAL_ITINERARY_PRODUCTION_GRAPH_ENABLED=False,
)
class AdminTransitPublicationTests(PublicationFixture, TransactionTestCase):
    def setUp(self):
        super().setUp()
        self.admin = self.make_user("test-admin", User.UserRole.ADMIN)
        self.client = APIClient()
        self.client.force_authenticate(self.admin)

    @staticmethod
    def make_user(name, role):
        return User.objects.create_user(
            email=f"{name}@example.com",
            USER_FNAME="Transit",
            USER_LNAME="Fixture",
            USER_ROLE=role,
            USER_STATUS=User.UserStatus.ACTIVE,
        )

    def headers(self, *, base=None, key=None):
        if base is None:
            base = self.active_id()
        return {
            "HTTP_X_TRANSIT_BASE_REVISION": str(base),
            "HTTP_IDEMPOTENCY_KEY": str(key or uuid4()),
        }

    def accepted(self, method, path, data=None):
        response = getattr(self.client, method)(ROOT + path, data, format="json", **self.headers())
        self.assertEqual(response.status_code, 202, response.data)
        return response.data["data"]["job"]

    def finish(self, job):
        self.assertEqual(jobs.process(job["id"]), jobs.State.PUBLISHED)
        response = self.client.get(f'{ROOT}publication-jobs/{job["id"]}/')
        self.assertEqual(response.status_code, 200, response.data)
        return response.data["data"]

    def test_create_retry_and_stale_requests_preserve_visible_records(self):
        headers = self.headers()
        response = self.client.post(ROOT + "routes/", {"code": "C"}, format="json", **headers)
        self.assertEqual(response.status_code, 202, response.data)
        job = response.data["data"]["job"]
        pending = self.client.get(ROOT + "publication/").data["data"]
        self.assertEqual(pending["outstanding_job_id"], job["id"])
        self.assertEqual(pending["active_revision_id"], self.base.pk)
        self.assertIsNone(job["completed_at"])
        self.assertFalse(JeepneyRoute.objects.filter(JRT_CODE="C").exists())
        duplicate = self.client.post(ROOT + "routes/", {"code": "C"}, format="json", **headers)
        self.assertEqual(duplicate.status_code, 202)
        self.assertEqual(duplicate.data["data"], {"job": job, "duplicate": True})
        conflict = self.client.post(ROOT + "routes/", {"code": "D"}, format="json", **headers)
        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(conflict.data["code"], "TRANSIT_IDEMPOTENCY_CONFLICT")
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            published = self.finish(job)
        discovery.assert_not_called()
        self.assertEqual(published["reused_pairs"], 1)
        self.assertEqual(published["calculated_pairs"], 0)
        self.assertIsNotNone(published["completed_at"])
        self.assertEqual(published["changes"]["routes"]["upserted_ids"], [JeepneyRoute.objects.get(JRT_CODE="C").pk])

        replay = self.client.post(ROOT + "routes/", {"code": "C"}, format="json", **headers)
        self.assertEqual(replay.status_code, 200)
        self.assertEqual(replay.data["data"], {"job": published, "duplicate": True})
        stale = self.client.post(
            ROOT + "routes/", {"code": "D"}, format="json", **self.headers(base=self.base.pk),
        )
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(stale.data["code"], "TRANSIT_BASE_CHANGED")
        self.assertEqual(TransferGraphPublication.objects.count(), 1)

    def test_rename_reverse_reassign_and_delete(self):
        path = f"routes/{self.a.JRT_ID_id}/"
        blocked = self.client.delete(ROOT + path, **self.headers())
        self.assertEqual(blocked.status_code, 400)
        self.assertFalse(blocked.data["errors"]["deletion"]["can_delete"])
        self.finish(self.accepted("patch", path, {"code": "AX"}))
        self.assertEqual(JeepneyRoute.objects.get(pk=self.a.JRT_ID_id).JRT_CODE, "AX")
        direction = f"route-variants/{self.a.pk}/"
        reversed_stops = [self.a.JRV_DESTINATION_ID_id, self.a.JRV_ORIGIN_ID_id]
        self.finish(self.accepted("patch", direction, {
            "origin_transit_point_id": reversed_stops[0],
            "destination_transit_point_id": reversed_stops[1],
            "transit_point_ids": reversed_stops,
            "geometry": [
                {"longitude": lon, "latitude": lat}
                for lon, lat in reversed(self.a.JRV_GEOMETRY.coords)
            ],
        }))
        self.a.refresh_from_db()
        self.assertEqual(list(self.a.route_transit_points.values_list("TRPT_ID_id", flat=True)), reversed_stops)
        self.finish(self.accepted("patch", direction, {"route_id": self.b.JRT_ID_id}))
        self.a.refresh_from_db()
        self.assertEqual(self.a.JRT_ID_id, self.b.JRT_ID_id)
        self.finish(self.accepted("delete", path))
        self.finish(self.accepted("delete", direction))
        self.assertFalse(JeepneyRouteVariant.objects.filter(pk=self.a.pk).exists())
        self.assertTrue(TransitPoint.objects.filter(pk__in=reversed_stops).count() == 2)

    def test_cross_city_direction_and_stop_only_edits(self):
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            route = self.finish(self.accepted("post", "routes/", {"code": "CROSS"}))
            route_id = route["changes"]["routes"]["upserted_ids"][0]
            stops = []
            for index, lon in enumerate((123.920, 123.935, 123.950)):
                point = self.finish(self.accepted("post", "transit-points/", {
                    "name": f"Cross-city {index}", "longitude": lon, "latitude": 10.350,
                }))
                stops.append(point["changes"]["points"]["upserted_ids"][0])
        discovery.assert_not_called()
        new = self.accepted("post", "route-variants/", {
            "route_id": route_id,
            "origin_transit_point_id": stops[0],
            "destination_transit_point_id": stops[2],
            "transit_point_ids": [stops[0], stops[2]],
            "geometry": [
                {"longitude": 123.920, "latitude": 10.350},
                {"longitude": 123.950, "latitude": 10.350},
            ],
        })
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            published = self.finish(new)
        self.assertEqual(discovery.call_count, 2)
        self.assertEqual((published["reused_pairs"], published["calculated_pairs"]), (1, 2))
        direction_id = published["changes"]["directions"]["upserted_ids"][0]
        with patch(PAIR_BUILDER, wraps=build_route_connection_pair) as discovery:
            self.finish(self.accepted("patch", f"route-variants/{direction_id}/", {"transit_point_ids": stops}))
            self.finish(self.accepted("patch", f"transit-points/{stops[1]}/", {"name": "Renamed road stop"}))
        discovery.assert_not_called()
        blocked = self.client.delete(ROOT + f"transit-points/{stops[1]}/", **self.headers())
        self.assertEqual(blocked.status_code, 400)
        self.assertFalse(blocked.data["errors"]["deletion"]["can_delete"])
        invalid = self.client.patch(
            ROOT + f"transit-points/{stops[1]}/",
            {"latitude": 10.360, "longitude": 123.935},
            format="json",
            **self.headers(),
        )
        self.assertEqual(invalid.status_code, 400)
        self.assertEqual(TransitPoint.objects.get(pk=stops[1]).TRPT_POINT.y, 10.350)

    def test_permissions_and_failed_publication_status_and_retry(self):
        job = self.accepted("post", "routes/", {"code": "C"})
        path = f'{ROOT}publication-jobs/{job["id"]}/'
        anonymous = APIClient()
        self.assertEqual(anonymous.get(path).status_code, 401)
        nonadmin = APIClient()
        nonadmin.force_authenticate(self.make_user("test-merchant", User.UserRole.MERCHANT))
        self.assertEqual(nonadmin.get(path).status_code, 403)
        self.assertEqual(nonadmin.post(path + "retry/").status_code, 403)
        self.assertEqual(nonadmin.post(ROOT + "routes/", {"code": "D"}, format="json").status_code, 403)
        self.assertEqual(self.client.post(path + "retry/").status_code, 409)

        apply = publications.apply_network_delta
        def fail_after_write(*args):
            apply(*args)
            raise DatabaseError("private fixture error")

        with patch.object(publications, "apply_network_delta", side_effect=fail_after_write):
            for attempt in range(jobs.MAX_ATTEMPTS):
                self.make_due(job["id"])
                jobs.process(job["id"])
                self.assert_unpublished()
        failed = self.client.get(path).data["data"]
        self.assertEqual(failed["state"], "failed")
        self.assertTrue(failed["retryable"])
        self.assertEqual(failed["failure_code"], "database_unavailable")
        self.assertNotIn("private", failed["failure"])
        self.assertEqual(self.client.post(path + "retry/").status_code, 202)
        self.finish(job)
        self.assertEqual(self.client.post(path + "retry/").status_code, 409)

    def test_two_admin_submissions_serialize_and_guard_internal_crud(self):
        with self.assertRaises(PermissionDenied):
            JeepneyRouteService.create_route({"code": "BYPASS"})
        self.assertEqual(self.client.post(ROOT + "routes/", {"code": "C"}, format="json").status_code, 400)
        second_admin = self.make_user("test-second", User.UserRole.SUPER_ADMIN)
        entered = Event()

        def competing():
            client = APIClient()
            client.force_authenticate(second_admin)
            try:
                entered.set()
                return client.post(
                    ROOT + "routes/", {"code": "D"}, format="json", **self.headers(base=self.base.pk),
                )
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=1) as pool:
            with transaction.atomic():
                self.accepted("post", "routes/", {"code": "C"})
                pending = pool.submit(competing)
                self.assertTrue(entered.wait(10))
            response = pending.result(timeout=20)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["code"], "TRANSIT_PUBLICATION_OUTSTANDING")
        self.assertEqual(TransferGraphPublication.objects.count(), 1)
        self.assertEqual(current_network(), self.before)
