# Experimental jeepney itineraries v1

Set `EXPERIMENTAL_ITINERARIES_ENABLED=true` on the backend to enable both endpoints for authenticated, active Explorers and Merchants, including with `DEBUG=False`. The backend flag defaults to disabled.

Set `EXPO_PUBLIC_EXPERIMENTAL_ITINERARIES_ENABLED=true` in the mobile release environment to open geometry-first guidance from the regular Jeepney Guide entry. When the flag is off or unset in a release build, the entry opens the legacy guide. Supported development clients default to geometry-first guidance when the flag is unset and use the legacy guide when it is explicitly `false`. Android uses the existing `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` setup. For iOS, set `EXPO_PUBLIC_EXPERIMENTAL_IOS_MAPS_API_KEY` in the native build environment with the itinerary flag enabled. An iOS binary without the native Google Maps configuration needs a new build to use geometry-first guidance.

## Contract

Both endpoints use `POST` with JSON, the existing SugboGo success envelope, and `Cache-Control: no-store`.

### Search

`/api/explorer/explore/businesses/{business_id}/itineraries/v1/search/`

Send `latitude`, `longitude`, and optional integer `max_transfers` from 0 to 2, default 2. The server uses the active business's current stored location as the destination.

The `data` object contains `business_id`, `origin`, `destination`, `max_transfers`, `options`, nullable `walking`, `reason`, `validation_stage`, and `coverage`. Coordinate objects use `latitude` and `longitude`. Each option contains `selection`, `rank`, ordered `route_sequence`, `alternative_routes`, `transfer_count`, `route_alignment_status`, `passenger_access_verified`, `passenger_ready`, `has_blocking_evidence`, ordered `walking_statuses`, and the distance and ranking fields listed below.

`alternative_routes` holds one list for each ride, with the other route codes a passenger can take for that ride. `walking` describes walking the whole trip, with `straight_line_distance_meters`, `walking_distance_meters`, `estimated_minutes`, `recommended`, and a nullable `path` with the same fields as the `path` of a detail walk. It is null when the walk is estimated to take more than 20 minutes. `recommended` is true when no suggested ride is estimated to be faster.

An empty search returns one of `no_route_near_origin`, `no_route_near_destination`, `no_forward_journey`, `candidate_excluded_by_validation`, `search_incomplete`, or `walking_is_shorter`. The last one means that rides exist, but the trip is at most a five-minute walk and every ride needs at least as much walking. `no_route_near_origin` and `no_route_near_destination` indicate a missing nearby projected endpoint. A validation exclusion carries `validation_stage` equal to `minimum_ride_distance` or `spatial`. Spatial diagnostics report a nearby endpoint available only on excluded geometry, or a forward direct ride on an excluded line. Those lines never become options. An interrupted search with completed options returns them and records the interruption under `coverage`.

`coverage` includes eligible `nearby_origin_variants` and `nearby_destination_variants` counts, `geometric_candidates_considered`, `geometric_candidates_truncated`, `candidates_evaluated`, `alternatives_unchecked`, `walking_checks_deferred`, `walking_provider_unavailable`, `variants_excluded_by_spatial_validation`, and nullable `incomplete_reason` (`candidate_budget` or `connection_budget`). Provider errors are also reflected in each affected candidate's walking statuses. The walking provider flag does not establish that the network is disconnected.

Mobile selections retain their originating search coverage while loading and displaying detail. Optional graph coverage fields describe supported transfer variants, not how many variants a request fully searched. Passenger copy distinguishes routes omitted from the preview from candidate-work exhaustion, without displaying graph identifiers. Unreviewed or technical source-endpoint direction labels use a route-code-only instruction; reviewed readable direction labels remain available. Detail batches its access and transfer gaps into one PostGIS geography-distance query to match search distance semantics.

Without the local indexed switch, graph search and live discovery retain their separate 20,000-work limits. That traversal completes shallower stages first and checks that each transfer can reach a later alighting position before expanding it. Direct itineraries and itineraries with transfers each retain up to 20 geometric candidates, with one candidate for each route sequence before any repeats, and contribute up to three preview options. Walking checks share one request budget and check the direct shortlist first. Close corridors can share a cell and the pilot can miss viable alternatives outside the budgets. A truncated or deferred evaluation leaves walkable alternatives unresolved.

Experimental search and detail require a valid, simple, nonzero, two-dimensional WGS84 LineString. Managed routes can extend across city boundaries, and routes and stops can be outside Cebu City. Transfer generation and itinerary eligibility use these geometries without a Cebu City boundary check. Candidates follow the stored vertex order and use forward slices that meet the minimum ride distance. Terminal names are stored display metadata. Experimental geometry eligibility, ride projections and selection freshness do not depend on terminal coordinates or route memberships. Admin authoring, seed validation and the legacy spatial audit still check ordered memberships, stop-to-line proximity and terminal alignment.

The experimental API uses geometry-first guidance. It performs zero Google WALK requests during search and detail. Walks are measured on the bundled OpenStreetMap network. The internal matcher still supports the optional 75/150-meter access samples for pedestrian experiments, while the guide uses its original local projections. Forward geometry, minimum ride length, access/egress radii, provisional transfer proximity, transfer limits and work budgets remain enforced.

Search retains the best geometric representative of each route sequence, so the same routes never appear twice with different transfer areas. Direct itineraries have a separate result pool, so transfers cannot displace every direct option.

### Walking network

`apps/transit/data/metro_cebu_walkways.bin.gz` holds the public streets, alleys and footpaths of Metro Cebu from OpenStreetMap, under the ODbL. Clients must credit OpenStreetMap contributors wherever they show its paths. Private ways, driveways and closed gates are excluded, and isolated pieces shorter than 1 km are dropped. The file marks footpaths that are not sidewalks or crossings. The server loads it once per process. Run `python manage.py generate_walking_network` to refresh the file, then check a few known walks and commit it. The command does not use the database.

Search finds routes within 500 straight-line meters of each end of the trip. It then compares places every 25 meters along the first and last route, refined to 5 meters, and moves the first boarding spot and the final drop-off to the place with the shortest walking and riding time. A move keeps at least 375 meters of the ride, or the current length of a shorter ride. A spot stays when reviewed evidence covers it, when the drop-off is within 75 meters of the merchant's approved arrival landmark, or when no mapped street is within 100 meters of that end of the trip. Transfer spots do not move here.

`walking_distance_meters` is the distance along streets in options, walks, totals and the walking suggestion. Off the network it is the straight line times 1.3. The server measures walks up to 2,000 meters first, and measures a longer one again with a limit of 10,000 meters, which takes about 0.15 seconds for each spot. Only walking the whole trip keeps the first limit, because it is suggested only when it is short. Transfer walks shorter than 50 straight-line meters always use the estimate. The `straight_line_` fields remain for older clients. Volunteers map OpenStreetMap, so a path can be missing or closed in reality.

### Data kept in memory

Each server process keeps these results between searches. No setting, database table or shared cache is involved.

| Data | Limit | When it is replaced |
| --- | --- | --- |
| Checked and measured route lines | 256 lines | A search reads every route from the database and finds saved results by the exact contents of the line. An edited line has different contents, so every process prepares it again on its next search. |
| Checked transfer connections | 300,000 connections, about 17 MB | The key holds the graph revision, block, route codes, both prepared lines and the transfer limits. A change to any of them reads the connections again. |

Search reads the transfer connections of a pair of routes once, after the block passes its checksum. The candidate, record and byte budgets still count every use, so saved data does not change which trips a search considers.

Search estimates ride lengths from the prepared lines and measures in PostGIS only the transfer trips that can still reach the shortlist. Each estimate has a stated maximum error. A trip is dropped only when it loses even with the error in its favor, and a ride close to the 25-meter minimum is always measured. The results are the same as when every ride is measured.

When a web server starts, it loads the walking network, place names, routes and transfer graph in the background (`itinerary_preload_service.py`). It accepts requests meanwhile. If something cannot be loaded, the server logs a warning and still starts, and searches report their usual errors. Celery workers and management commands do not load this data.

### Ranking and spots

Ranking estimates door-to-door travel time, followed by ride distance and deterministic positional identity. `ranking_cost_meters` expresses that time as straight-line walking meters: `walking_distance_meters` divided by 1.3, plus the ride distance converted at `RIDE_COST_PER_METER`, plus `TRANSFER_PENALTY_METERS` for each transfer. The assumptions are in `apps/transit/constants.py`: walking at 75 meters per minute with a 1.3 street detour factor, riding at 200 meters per minute (12 km/h), a 5-minute first wait, and 10 minutes for each transfer. These are planning assumptions, not measured times. `estimated_minutes` gives the same estimate in whole minutes, rounded up, so the app must present it as approximate.

Suggestions are ordered by the same time with each walking minute counted as `WALKING_EFFORT_FACTOR` (1.5) minutes, because walking is more tiring than riding. This order also decides which trips fill the limited places. `estimated_minutes` and `ranking_cost_meters` keep the real estimate, so an option can appear above a slightly faster one that needs more walking.

A trip with transfers is hidden when its first ride is a route that another suggested option already takes directly to the destination, from a boarding spot within 30 meters, and that option is faster and needs no more walking. A passenger who cannot board that jeepney cannot start the hidden trip either. The trip stays when its first ride has alternative routes. Hidden trips leave their place to the next candidate. Slow trips are never hidden only for being slow.

A trip with transfers is hidden when one of its rides is shorter than 375 meters, a five-minute walk at 75 meters per minute. Waiting for another jeepney takes longer than walking that far. The trip stays when it is estimated to be faster than every trip without such a ride, so this rule never empties a result. The rule runs after spots move to street corners, because a move can shorten a ride. Hidden trips are not replaced, because the next candidates are usually much slower. Direct rides are not affected.

Options with the same number of rides merge when, on every ride, both routes board within 30 meters of each other, alight within 30 meters of each other, and have ride lengths within 10 percent. Their route alignment status and access evidence must also match. The better-ranked itinerary supplies the signed geometry, and the other codes go into `alternative_routes`. A selection also binds the alternatives' variant revisions, so a changed alternative makes the selection stale. Search performs zero Places lookups.

After the shortlist is chosen, each suggested spot moves along its own route to the closest street corner. The move is at most 75 meters, and the route must pass within 30 meters of the corner. Both routes of a transfer must meet the same corner, and each merged route must also pass the new spot within 75 meters of its own spot on the same ride. A ride keeps its spots when a merged ride is 150 meters or shorter. The final drop-off prefers the merchant's approved arrival landmark when the route passes within 75 meters of it. A spot stays in place when nothing named is close, when reviewed access evidence covers it, or when the move would break the ride. Options are measured and ranked again after the move, and the selection signs the final positions.

Corner and landmark names come from `apps/transit/data/metro_cebu_place_names.json`, an OpenStreetMap extract under the ODbL. Clients must credit OpenStreetMap contributors wherever they show these names. Run `python manage.py generate_place_names` to refresh the file, then review and commit the difference. The command does not use the database. A corner is a recognizable place, not a confirmed jeepney stop. The bounded preview retains up to three options per direct/transfer pool. Incomplete graph search remains explicit.

Compatibility walking fields remain in the response. Intentional omission uses status `not_evaluated`, null mapped distance, duration and polyline, and empty provider warnings. `walking_checks_deferred` and `walking_provider_unavailable` remain false when no provider check was attempted. A known prohibited or invalid access location still retains its independent evidence. `has_blocking_evidence` no longer acquires Google walking failures in the default guide flow.

### Detail

`/api/explorer/explore/businesses/{business_id}/itineraries/v1/detail/`

Send `selection` from the search response. The signed token is valid for ten minutes and binds the authenticated account, business and location, search origin, transfer limit, ordered route positions, variant revisions, and relevant access evidence. Keep it out of URLs, logs, and durable storage. It contains the search origin, so treat it as location data. The server revalidates before and after external evaluation, rebuilds the selected geometry, and checks current access and route-review evidence. Landmark availability can change between requests.

The `data` object contains `business_id`, `origin`, `destination`, `max_transfers`, `rank`, `transfer_count`, `route_alignment_status`, `passenger_access_verified`, `passenger_ready`, `has_blocking_evidence`, `ride_legs`, `transfers`, `access_walk`, `egress_walk`, nullable `arrival_landmark`, and `totals`. `arrival_landmark` is the merchant's approved arrival point with its `access_directions`.

- Each ride contains `variant_id`, `geometry_revision`, `route_code`, `alternative_route_codes`, `route_alignment_status`, nullable `route_provenance`, recorded `direction` labels with `from` and `toward`, `boarding`, `alighting`, `ride_distance_meters`, and ordered `geometry` coordinates.
- Each ride also contains `passing_landmarks` (up to three, in travel order) and a nullable `get_ready_landmark`. Each has a `name`, a `location` and `meters_before_stop`, the ride distance left when the jeepney passes it. They come from `ride_landmarks` in the place name file: mapped buildings such as malls, hospitals, markets, terminals, churches and schools, ranked by how easily passengers recognize them. A building counts when its edge is within 40 meters of the route. The place to get ready is 250 to 800 meters before the stop and is never one that the ride passes twice. Rides under two kilometers have no `passing_landmarks`. When routes are interchangeable, every route must pass the place. A name that already describes one of the trip's spots is not used again. To hide a wrong or closed place, add it to `HIDDEN_RIDE_LANDMARKS` in `place_name_generation_service.py` and run `generate_place_names`. These names need the same OpenStreetMap credit.
- `other_street_route_codes` lists the alternative routes that leave the drawn `geometry` by more than 60 meters for at least 200 meters before they reach the same drop-off. Clients should tell passengers, because the map shows only the suggested route.
- Each ride also contains a nullable `heading_landmark`, a place that every route for the ride reaches at or after the drop-off. Clients show it as "Toward …" so that passengers board in the right direction. The best-known building within 1.5 kilometers of the end of the route comes first, then one within 2.5 kilometers, then any mapped place within 250 meters of the end, then any building farther ahead. Interchangeable routes must share the place; when they separate right after the stop, the landmark beside the stop is used. A place that names the boarding spot is not used. The name comes from the map and is not the jeepney's signboard. Places that people know by a shorter name are listed in `LOCAL_PLACE_NAMES` in `place_name_generation_service.py`. `HEADING_NAMES`, `ROUTE_END_PLACES` and `HIDDEN_HEADINGS` in `ride_landmark_service.py` adjust only the directions.
- Each access object contains a `route_position` coordinate with `fraction`, a nullable `access_coordinate`, `coordinate_status`, `permission`, `passenger_location_verified`, a nullable `landmark`, and a nullable `spot_name` with nullable `corner` and `landmark` names and a nullable `landmark_location` coordinate for that landmark. The landmark is within 150 meters when the spot has a corner, and within 75 meters when the landmark alone names the spot. Google is asked for a `landmark` only when `spot_name` is null. Landmarks include `place_id`, `name`, `address`, `location`, `distance_meters`, `source`, and provider `attributions` with `name` and `url`.
- Each transfer contains `from_variant_id`, `to_variant_id`, `validation_status`, `passenger_access_verified`, `passenger_ready`, `centerline_gap_meters`, `alighting_route_fraction`, `boarding_route_fraction`, and `walk`. The transfer coordinates are in the adjacent ride access objects and the walk endpoints.
- Each walk contains nullable `from` and `to` coordinates, a nullable `path_token` for the Walk endpoint, a nullable `path`, `walking_distance_meters`, `status`, nullable `diagnostic_code`, `straight_line_distance_meters`, `estimated_minutes` (this walk's unrounded share of the trip's estimated time), nullable `mapped_distance_meters`, nullable `duration_seconds` and `encoded_polyline`, nullable `provider_start` and `provider_end` coordinates, nullable `source`, and `warnings`. Diagnostic codes distinguish conditions such as missing or displaced provider endpoints, missing provider configuration, and provider request failures. The API does not return raw provider errors. Mapped fields remain null in the geometry-first guide. Straight-line fields are explicitly estimated distances.
- Search options and detail totals use `mapped_walking_distance_meters` (nullable if any walk lacks a usable path), `straight_line_walking_distance_meters`, `ride_distance_meters`, `transfer_penalty_meters`, `ranking_cost_meters`, and `estimated_minutes`.

The existing error envelope carries invalid inputs as 400, unauthenticated requests as 401, and disallowed accounts as 403. A disabled feature, missing destination, or invalid or mismatched selection returns 404. A changed business location, variant revision, or relevant access record returns 409 `STALE_ITINERARY`. A variant that becomes ineligible also returns 409. An expired selection returns 410 `EXPIRED_ITINERARY`. Server throttles are three search, six detail and ten walk requests per minute per user, in addition to the existing general user rate.

Detail enriches boarding and alighting areas for each selected ride, including both sides of transfers, through the existing Google Places service. Up to six exact-coordinate lookups share the existing 12-second provider scheduling window. Duplicate coordinates reuse request-local results. Missing landmarks and Places failures leave the itinerary available. No provider content is retained between requests.

Walks use the bundled OpenStreetMap network described under Walking network. `path` has the same fields as the Walk response and is null when the walk is shorter than 50 meters, longer than 10,000 meters, or not on the network. It also has `uses_footpaths`, which is true when at least 20 meters are on footpaths away from streets. Google Maps can miss those, so its route can be much longer, and the app must say so wherever it links to Google Maps. Without a path, the app asks the Walk endpoint, which uses Google.

### Walk

`/api/explorer/explore/businesses/{business_id}/itineraries/v1/walk/`

Send a walk's `path_token` from the detail response as `walk`. The signed token holds the account, the business, and the walk's two coordinates, so only a walk from an opened itinerary can be requested. It is valid for 12 hours because a passenger can need the final walk long after choosing the trip. Treat it as location data.

The `data` object contains `status`, nullable `distance_meters`, `duration_seconds` and `encoded_polyline`, and `warnings`. Only the status `available` carries a path. Each call makes at most one Google Routes request, which Google bills, and the server keeps none of its content. The path does not change ranking, trip time, or passenger readiness.

An invalid or mismatched token returns 404, and an expired one returns 410 `EXPIRED_ITINERARY`.

## Passenger evidence and mobile display

The optional `EXPERIMENTAL_ITINERARY_ROUTE_EVIDENCE` setting is a JSON array of records with `variant_id`, `geometry_revision`, `alignment_status` (`unreviewed`, `reviewed`, or `disputed`), and optional display-safe `provenance`. Setting `reviewed` requires a provenance reference and independent review of the current stored service alignment and direction. Missing or stale review records leave the geometry `unreviewed`. Authenticated, active Explorers and Merchants can inspect a disputed or unreviewed line when the feature is enabled. Its recorded terminal labels do not establish actual service.

The optional deployment setting `EXPERIMENTAL_ITINERARY_ACCESS_EVIDENCE` is a JSON array of trusted review records with `variant_id`, `geometry_revision`, `fraction`, `use` (`boarding` or `alighting`), `coordinate_verified`, `permission` (`unknown`, `permitted`, or `prohibited`), and access `latitude` and `longitude` when supplied. Evidence applies only to its exact position and revision. Empty evidence leaves locations provisional. Use verified curb or platform coordinates and independent operational permission, including for the starting and final ride. Provider snaps and nearby landmarks are display evidence.

Overall `passenger_ready` still requires reviewed alignment for every ride plus `passenger_access_verified`, which requires pedestrian connectivity and verified, permitted access. Default geometric guidance leaves pedestrian connectivity unchecked and therefore does not grant passenger readiness. Transfers apply the same rule to their two connected routes and endpoints. Route reviews and access records are checked when reopening a selection. The revision is now derived from the ordered geometry and route code. Old search selections and review records issued against the previous revision hash need a fresh search and review against the new revision.

The geometry-first guide uses a Google-native map displaying stored jeepney geometry, origin, destination and suggested areas. It labels straight-line distances as estimates and keeps route-review and access warnings. Places references retain their Google and third-party attribution. The app draws the paths that arrive with the trip. When the trip opens, it requests the path of any other walk of at least 50 straight-line meters from the Walk endpoint and draws it with its distance, time and any provider warnings. A failed request is repeated only when the passenger selects that walk. The path's distance and time also replace that walk's estimates in the trip totals. Without a path, it keeps the straight line and says so. Optional Directions links open Google Maps with the two selected coordinates and walking mode. Production release still needs field verification, device and coverage checks, and review of the applicable Google Maps terms. Any Phase 5 offline snapshot needs its own retention rules for Google content.

## Railway production graph opt-in

Attach one persistent volume to the single-replica `sugbogo-api` service, for example at `/var/lib/sugbogo/transfer-graphs`. Railway supplies `RAILWAY_VOLUME_MOUNT_PATH` at runtime. Place `graph.jsonl`, `graph.pair-index`, `inventory.json`, and `complete.json` in a directory named for the pinned revision on that volume. Upload into a staging directory using authenticated Railway volume commands or SFTP, compare all four files with the verified local copies, and rename the staging directory into place. The API process needs read access to those files.

```dotenv
DEBUG=False
EXPERIMENTAL_ITINERARIES_ENABLED=true
EXPERIMENTAL_ITINERARY_DEVELOPMENT_GRAPH_ENABLED=false
EXPERIMENTAL_ITINERARY_PRODUCTION_GRAPH_ENABLED=true
EXPERIMENTAL_ITINERARY_GRAPH_REVISION=14e8263fb80b862e5a05b8f5bb42dd90a4b2ba8120aefd4648a88288ee135c53
EXPERIMENTAL_ITINERARY_GRAPH_SHA256=fc49619c4b3f6aee8d08be417fd47dd4a7257a36515c957aca302130a354ddaf
```

The production graph flag defaults to false and uses the existing PostGIS connection. Enable it after confirming the staged artifact maps uniquely to all 76 production directions by route code and ordered EWKB. Search keeps the same index and block integrity checks and returns `503 ITINERARY_GRAPH_UNAVAILABLE` if an enabled graph cannot be used. Admin direction deletion uses the same configured graph. To revert to live discovery, turn the production graph flag off.

This revision has been live since December 31, 2026, when the `04M` Ayala Center to Lahug and `06H` Guadalupe to SM City Cebu directions were added. The previous revision, `fc08d20e1ac317311693c6e4c5d8fc480d34f6266159ce8fd037ed7c65d23207` with checksum `59f1d17ccf5b422a6063c44a9c3bd113bd59970d90608beaec4fb411875f5e7a`, remains on the volume. It covers the 74 earlier directions. Under it, the two new directions work for direct rides only.

When adding directions, keep searches available by working in this order:

1. Back up the production database.
2. Build and index a graph for the current production directions plus the new ones, then upload and verify it as described above.
3. Add the directions to the production database. The active graph still works and treats them as direct rides only.
4. Set the new revision and checksum together. A graph that lists a direction missing from the database makes searches return 503, so never switch before step 3.

Changing these variables makes Railway rebuild `sugbogo-api` from the latest `main`, not from the commit that was running. Check what `main` contains first.

## Local indexed graph opt-in

The experimental search service can pass the existing Milestone 3.3 evaluator a managed-ID adapter for a verified development graph. Configure the following in the backend's ignored local `.env`, then restart the backend:

```dotenv
EXPERIMENTAL_ITINERARIES_ENABLED=true
EXPERIMENTAL_ITINERARY_DEVELOPMENT_GRAPH_ENABLED=true
EXPERIMENTAL_ITINERARY_GRAPH_REVISION=c15b848f53be340855e5f5edc8376c404ce87f4f6d0d416bdffe636931b31634
EXPERIMENTAL_ITINERARY_GRAPH_SHA256=c0d5094a143728873cd99fc8bb50d34be8513abd241f834f093c157e9e2b6b40
```

The graph lives at `.connection-graphs/<revision>/` and must already have its verified `graph.pair-index`, `inventory.json`, `complete.json`, and `graph.jsonl`. No graph generation runs in an API request. Compact metadata is reused within a worker. Sidecar identity changes trigger a metadata reload; graph/inventory/manifest changes invalidate a cached reader. Each selected block is authenticated before its records are reconstructed. Later searches in the same worker can reuse the reconstructed records, as described under Data kept in memory. Requests do not hash or load the complete graph.

Activation requires `DEBUG=True`, a loopback PostgreSQL host, and a connected server whose `inet_server_addr()` is loopback. Nonlocal or nondebug use, missing pins/artifacts, incompatible inventory, and corrupted selected data return HTTP 503 with `ITINERARY_GRAPH_UNAVAILABLE`. There is no live-discovery fallback when this opt-in fails. Disabling the switch restores the existing live-discovery path. This is development configuration, not a production deployment option.

Every artifact direction must match exactly one currently eligible managed variant by route code and ordered WGS84 EWKB. Artifact IDs are never assumed to be managed primary keys. Fractions, coordinates, gaps, evidence and record order are unchanged during translation. Mapping is rebuilt against current database identities for each search. Detail uses the existing signed managed IDs, fractions and geometry/evidence revisions; it restores the selected rides rather than performing another search.

The current local inventory has 64 eligible variants. All 58 graph directions map uniquely to managed IDs 7–64, including reversed source ordering for some route directions. The additional variants are managed IDs 1–6: two `14D`, one `17B`, one `13D`, and two `04LLLL`. Identical geometry on `04LLLL` does not permit aliasing it to graph `04L`. All 64 remain eligible for direct rides; transfer connectivity covers only the 58 matched directions. No route records are altered.

When enabled, `coverage` adds `graph_revision`, `graph_variant_count`, and `variants_outside_graph`. These additive fields are omitted on the old path. For transfer searches with nearby endpoints, uncovered variants prevent exhaustive coverage: `alternatives_unchecked=true` and existing `connection_budget` is used unless a more immediate existing interruption such as `candidate_budget` already applies. The uncovered-ID list distinguishes limited inventory coverage from a connection-read cap. Direct-only searches still cover all eligible managed variants; absent endpoints can still produce the established complete no-nearby-route diagnosis.

The indexed evaluator interleaves one- and two-transfer expansions under the unchanged shared 20,000-work budget and existing 20,000-source-record/8 MiB read caps. Sequences are visited by their minimum endpoint access-plus-egress bound, then deterministic variant identity. This changes bounded scheduling only: no sequence is removed and the ranking cost does not depend on it. It prevents less promising low-ID routes from consuming the entire budget before closer boarding alternatives are visited. Full-search parity is covered by exhaustive fixture regressions. Remaining partial coverage is reported through the existing reasons.

Ranking uses the travel-time cost described under Search, for both direct rides and transfers. Two-transfer candidates may be validated and still lose every preview slot to cheaper one-transfer candidates. No transfer-depth quotas are added. All provisional access, unreviewed alignment, deferred walking and passenger-readiness rules remain in force.

### Local HTTP verification

Verification used authenticated TCP HTTP against `sugbogo_db` at `localhost` (server `::1/128`). Request middleware enforced read-only transactions and a five-second per-statement limit. Exact audit coordinates used process-local destination fixtures; no application business rows were created. A separate HTTP run used business 1's actual managed destination lookup without a destination override. All returned options were reopened successfully with HTTP 200; their rides were forward, at least 25 m, and had map geometry. Passenger readiness remained false. Ordered managed route geometry fingerprints were unchanged before and after.

Representative single-run search times include HTTP, authentication, eligibility, evaluation and serialization; they are not file-seeking benchmarks or statistically controlled latency estimates:

| Request | Live discovery | Indexed evaluator | Indexed raw validated direct / one / two | Indexed records / bytes read | Coverage |
| --- | ---: | ---: | --- | --- | --- |
| Audit distant-boarding case | 4.259 s | 5.827 s | 16 / 5,500 / 5,622 | 3,406 / 551,610 | candidate budget |
| Original direct 06G fixture, max 0 | 1.170 s | 1.377 s | 1 / 0 / 0 | 0 / 0 | complete |
| Original one-transfer destination, max 1 | 2.098 s | 5.333 s | 4 / 10,801 / 0 | 16,726 / 2,710,724 | candidate budget |
| Original northern destination, max 2 | 2.217 s | 6.629 s | 0 / 2,225 / 7,515 | 9,108 / 1,469,997 | candidate budget |

For the audit case, old discovery accepted 20,565 segment pairs and stopped at `segment_pair_budget`, yielding zero connections and zero transfer journeys. It returned direct 02B at score 230.17364014. Indexed search used zero live-discovery work and returned 04D → 02B, 04H → 02B and 09G → 02B at score 100.0 ahead of the preserved direct options. It consumed exactly 20,000 candidate work units, so these are partial recommendations.

The northern destination has one-transfer alternatives in the full network (08G/09G/10G → 13B at score 100.0); it is not a two-transfer-required full-network case. Its two-transfer candidates are evaluated but excluded by unchanged ranking/shortlisting. A small verified graph fixture separately proves a two-transfer-required network through search/detail, including actual TCP HTTP/JWT regression coverage. This does not assert that the full-network preview displays two transfers for that destination.

The real business-1 HTTP check returned three transfer options at score 137.85903078 before three direct options at 162.5663346; search took 9.486 s and reported `candidate_budget`. This is a functional coverage improvement, not a claim that the full-network search is fully optimized. Missing revision and checksum mismatch returned HTTP 503, without fallback. Detailed token-free HTTP evidence is retained locally under ignored `.analytics-demo/indexed-explorer-api/`.

## Phase 4 files

### Created

- Backend Explorer `serializers/experimental_itinerary_serializers.py`, `services/experimental_itinerary_service.py`, `views/experimental_itinerary_views.py`, and `views/tests/test_experimental_itinerary_views.py`.
- This backend contract document, `docs/experimental-itineraries-v1.md`.
- Mobile Expo route `src/app/(explorer)/business/[businessId]/experimental-itineraries.tsx`.
- Mobile Explore `api/experimentalItinerary.service.ts`, `constants/experimentalItinerary.constants.ts`, `hooks/useExperimentalItinerary.ts`, and `types/experimentalItinerary.types.ts`.
- Mobile Explore `screens/ExperimentalItineraryScreen.tsx`, `screens/__tests__/ExperimentalItineraryScreen.test.tsx`, `components/getting-there/ExperimentalItineraryDetails.tsx`, and `components/getting-there/ExperimentalItineraryMap.tsx`.

### Modified

- Backend `config/settings.py`, Explorer `urls.py`, and transit `coordinate_journey_service.py` and `pedestrian_journey_service.py`.
- Mobile `app.config.ts` and Explore `screens/GettingThereScreen.tsx`.
