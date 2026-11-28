# Staged transit graph publication

The backend service is disabled by default. Explorer still uses the configured file reader. The publication service rejects submissions and writes while either file graph mode is enabled. Migrations do not create an active pointer or dispatch work.

## Backend interface

- `transfer_graph_publication_service.submit(expected_base_id=..., mutations=..., source=...)` takes an authorized caller's complete proposed upserts and deletes. The approved seed adapter must retain its dataset approval, fingerprint and backup checks. The Admin adapter must retain role checks, writer validation and change attribution. Neither adapter is connected yet.
- A batch contains optional `routes`, `points` and `directions` arrays. Upserts use `id` and the complete record fields. Routes use `code`, points use `name` and `geometry`, and directions use `route_id`, `geometry` and ordered `point_ids`. Use WGS84 EWKT or EWKB. Existing IDs are positive integers. A string is a temporary ID defined in that record type's array. Delete rows contain the managed `id` and `delete: true`.
- The source contains `kind` (`admin` or `approved_seed`) and an audit `reference`. Keep references stable across retries. The same request and base return the same job. One distinct open request is allowed at a time. With no inventory or discovery profile changes, submissions return a completed job referencing the existing active revision.
- `transfer_graph_publication_service.status(job_id)` gives the state, completed and total pairs, target revision, and sanitized failure fields. `transfer_graph_job_service.retry(job_id)` submits an eligible failed job only while its expected base, discovery profile and request order still match.

New routes, points and directions reserve real IDs from their PostgreSQL sequences at staging. Sequence gaps are expected after abandoned requests. Publication reuses those IDs. Unchanged stops and membership rows retain their identities. The complete target, resolved mutations, source, base network digest, and discovery profile are immutable.

## Execution and recovery

In a future coordinated rollout, use the same PostGIS and Redis configuration on the API, workers and Beat. The processing worker must consume `transit_graph`. A worker consuming the default `celery` queue must handle the recovery task. For example, a dedicated Linux worker can use `celery -A config worker -Q transit_graph --concurrency=1`, alongside the default worker and a single Beat instance. Enable `TRANSIT_GRAPH_PUBLICATION_ENABLED` only with a prepared native active base, a coordinated reader cutover, and all authorized transit writers participating in staging.

Each processing delivery handles at most four pairs. The lease is 180 seconds and renews before creation, individual pair starts, and sealing. Celery uses a 135-second soft limit and 150-second hard limit with late acknowledgement and requeue on worker loss. Use a time-limit-capable worker pool and direct PostgreSQL connections or session pooling for the incremental build advisory lock. The pair builder retains its own discovery limits. Three consecutive failed or expired attempts exhaust automatic retries. Handled transient failures wait 30 then 60 seconds. A successful partial stage resets the counter and schedules its continuation after commit.

Beat schedules recovery every 30 seconds while enabled. Recovery reads PostgreSQL for due pending, due ready, and expired-owner jobs. Redis delivery carries only the job ID. Losing a broker message leaves the request discoverable. Duplicate deliveries race for the same database lease and only one owner proceeds. The originally staged build epoch prevents a delayed worker from displacing a newer build.

## Publication and read consistency

The commit order is the shared spatial advisory lock, transit table locks in approved-import order, the active pointer, the active base revision, then the owned job. Within the transaction, the worker validates the sealed target and current transit inventory, applies the staged mutations, checks the resulting inventory against the target, switches the singleton pointer, and completes the job. Pair discovery runs outside publication locks. Previously sealed revisions and shared connection records stay intact.

For controlled searches, load `PublishedTransitRead` and pass it to the Explorer itinerary service. The reader and route inventory stay pinned to the same immutable revision. When publication is enabled, legacy direct search and map guidance keep related reads in a single PostgreSQL snapshot or an enclosing transaction protected by the shared transit lock. Signed selection reconstruction retains its existing selected-direction, destination and evidence checks.
