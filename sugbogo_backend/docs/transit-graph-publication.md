# Staged transit graph publication

The backend service is disabled by default. Explorer still uses the configured file reader. The publication service rejects submissions and writes while either file graph mode is enabled. Migrations do not create an active pointer or dispatch work.

## Backend interface

- `transfer_graph_publication_service.submit(expected_base_id=..., mutations=..., source=...)` takes an authorized caller's complete proposed upserts and deletes. The Admin transit API and `import_approved_transit` use this interface when publication is enabled. Existing file-backed deployments continue to use their synchronous contracts and graph-backed deletion protection.
- A batch contains optional `routes`, `points` and `directions` arrays. Upserts use `id` and the complete record fields. Routes use `code`, points use `name` and `geometry`, and directions use `route_id`, `geometry` and ordered `point_ids`. Use WGS84 EWKT or EWKB. Existing IDs are positive integers. A string is a temporary ID defined in that record type's array. Delete rows contain the managed `id` and `delete: true`.
- The source contains `kind` (`admin` or `approved_seed`) and an audit `reference`. Keep references stable across retries. The same request and base return the same job. One distinct open request is allowed at a time. With no inventory or discovery profile changes, submissions return a completed job referencing the existing active revision.
- `transfer_graph_publication_service.status(job_id)` gives the state, completed and total pairs, target revision, and sanitized failure fields. `transfer_graph_job_service.retry(job_id)` submits an eligible failed job only while its expected base, discovery profile and request order still match.

New routes, points and directions reserve real IDs from their PostgreSQL sequences at staging. Sequence gaps are expected after abandoned requests. Publication reuses those IDs. Unchanged stops and membership rows retain their identities. The complete target, resolved mutations, source, base network digest, and discovery profile are immutable.

## Admin API

All endpoints are under `/api/admin/transit/` and use the existing Admin and Super Admin permissions.

| Method and path | Success response |
| --- | --- |
| `GET publication/` | 200 with `data.enabled`, `data.active_revision_id`, and `data.outstanding_job_id`. Both IDs are nullable. |
| `GET publication-jobs/<id>/` | 200 with the job in `data`. An unknown job returns 404. |
| `POST publication-jobs/<id>/retry/` | 202 with `data: {job, duplicate: false}`. Ineligible retries return 409 `TRANSIT_RETRY_CONFLICT`. Retry while publication is disabled returns 403. |
| `POST routes/`, `route-variants/`, or `transit-points/` | Staged mutation response when enabled. |
| `PUT`, `PATCH`, or `DELETE` on any of those detail paths | Staged mutation response when enabled. |

Requests and responses use the existing success and error envelopes. Enabled CRUD requests keep their original payloads and require `X-Transit-Base-Revision` with the active ID from `publication/`, and `Idempotency-Key` with a UUID. The same authenticated Admin can replay the original method, path, body, base ID, and key to retrieve the same job, including after publication has changed the live records. The server ignores these headers for disabled-mode CRUD.

The staged mutation response has `data: {job, duplicate}`. It is 202 while the job is pending, processing, or ready, and 200 for a terminal response, including an already published no-op. A replay sets `duplicate: true`. Terminal job states are published, failed, and superseded. The HTTP response confirms retrieval or acceptance. Only the `published` job state confirms a published change. Published lists and details continue to show the current live records while a job runs.

The job fields are `id`, `state`, `base_revision_id`, nullable `target_revision_id`, `source` (`admin` or `approved_seed`), and `changes` keyed by `routes`, `points`, and `directions`. Each change entry has integer arrays `upserted_ids` and `deleted_ids`. Progress fields are `completed_pairs`, `total_pairs`, and nullable `reused_pairs` and `calculated_pairs`. The two breakdown counts are null if a crash or failed stage committed pairs before its outcome could be recorded. `submitted_at` and nullable `completed_at` are ISO 8601 timestamps. `failure_code` and `failure` are nullable sanitized fields. The `retryable` boolean reflects eligibility at the time of retrieval. The retry call checks eligibility again under locks.

| Response | Meaning |
| --- | --- |
| 400 `VALIDATION_ERROR` | Missing or invalid publication headers, an invalid proposed mutation, or an existing deletion dependency. |
| 409 `TRANSIT_BASE_CHANGED` | Reload the published revision and review the change again. |
| 409 `TRANSIT_PUBLICATION_OUTSTANDING` | A distinct staged Admin or seed batch is ahead of this request. |
| 409 `TRANSIT_IDEMPOTENCY_CONFLICT` | The same Admin already used this key with a different base, method, path, or body. |
| 401 or 403 | Existing authentication and role checks. |

## Admin Web handoff

- `services/transitNetworkService.js` currently unwraps only `response.data.data`. Add mode, job, and retry calls. Send the two headers on enabled writes and keep the status or response shape so callers can distinguish staged and synchronous results.
- `hooks/transitQueryKeys.js` and `hooks/useTransitQueries.js` own published query keys and reads. Add a publication query and job polling. Use the outstanding ID on entry, retain the last submitted ID across editor navigation, and stop polling published, failed, or superseded jobs.
- `hooks/useTransitMutations.js` currently invalidates caches and removes deleted entries on HTTP success. Keep that behavior for synchronous writes. Defer invalidation, deletion, and selection updates for staged writes until the job is published. On a 409, distinguish stale base, outstanding job, and reused key.
- `components/workspace/TransitNetworkWorkspace.jsx` owns selection and editor callbacks. `components/routes/RouteForm.jsx`, `hooks/useRouteVariantWorkspaceEditor.js`, and `hooks/useTransitPointWorkspaceEditor.js` currently consume a saved record. Use the job result for pending feedback and refetch the published record using its managed ID after publication. In the inline stop-creation flow, add the stop to the ordered membership editor only after its own job publishes.
- `components/routes/TransitRouteDeleteModal.jsx` and `components/transit-point-workspace/TransitPointDeleteModal.jsx` currently call their deleted callbacks on HTTP success. Defer these callbacks until publication. Failed and superseded jobs leave published map entries and selections available.

The local write modes of `seed_cebu_city_transit`, `seed_transit_direct_baseline`, `import_04l_osm_dev`, and `import_local_draft_transit` are blocked while publication is enabled. Their previews and the read-only audit and export paths remain available.

## Execution and recovery

For local integration, enable publication and disable both file graph modes in the process environment. Run `python manage.py bootstrap_transfer_graph_publication --revision <sealed-native-id> --confirm-database <local-test-database>` against the disposable PostGIS copy. The command checks the exact published inventory and current discovery profile under the transit write locks. It creates only the first pointer.

In a future coordinated rollout, use the same PostGIS and Redis configuration on the API, workers and Beat. The processing worker must consume `transit_graph`. A worker consuming the default `celery` queue must handle the recovery task. For example, a dedicated Linux worker can use `celery -A config worker -Q transit_graph --concurrency=1`, alongside the default worker and a single Beat instance. Enable `TRANSIT_GRAPH_PUBLICATION_ENABLED` only with a prepared native active base, a coordinated reader cutover, and all authorized transit writers participating in staging.

Each processing delivery handles at most four pairs. The lease is 180 seconds and renews before creation, individual pair starts, and sealing. Celery uses a 135-second soft limit and 150-second hard limit with late acknowledgement and requeue on worker loss. Use a time-limit-capable worker pool and direct PostgreSQL connections or session pooling for the incremental build advisory lock. The pair builder retains its own discovery limits. Three consecutive failed or expired attempts exhaust automatic retries. Handled transient failures wait 30 then 60 seconds. A successful partial stage resets the counter and schedules its continuation after commit.

Beat schedules recovery every 30 seconds while enabled. Recovery reads PostgreSQL for due pending, due ready, and expired-owner jobs. Redis delivery carries only the job ID. Losing a broker message leaves the request discoverable. Duplicate deliveries race for the same database lease and only one owner proceeds. The originally staged build epoch prevents a delayed worker from displacing a newer build.

## Publication and read consistency

The commit order is the shared spatial advisory lock, transit table locks in approved-import order, the active pointer, the active base revision, then the owned job. Within the transaction, the worker validates the sealed target and current transit inventory, applies the staged mutations, checks the resulting inventory against the target, switches the singleton pointer, and completes the job. Pair discovery runs outside publication locks. Previously sealed revisions and shared connection records stay intact.

For controlled searches, load `PublishedTransitRead` and pass it to the Explorer itinerary service. The reader and route inventory stay pinned to the same immutable revision. When publication is enabled, legacy direct search and map guidance keep related reads in a single PostgreSQL snapshot or an enclosing transaction protected by the shared transit lock. Signed selection reconstruction retains its existing selected-direction, destination and evidence checks.
