"""Construct bounded jeepney itineraries from directed centerline positions."""

import math
from bisect import bisect_right
from collections import defaultdict
from collections.abc import Callable, Hashable, Iterable, Iterator, Mapping
from dataclasses import dataclass, field, replace
from functools import cache
from heapq import nsmallest
from itertools import batched
from typing import TYPE_CHECKING

from django.contrib.gis.geos import LineString, Point
from django.db import OperationalError, transaction
from rest_framework.exceptions import ValidationError

from apps.transit.constants import (
    BOARDING_WAIT_MINUTES,
    DIRECT_ROUTE_SEARCH_RADIUS_METERS,
    RIDE_COST_PER_METER,
    STRAIGHT_LINE_WALKING_METERS_PER_MINUTE,
    TRANSFER_PENALTY_METERS,
)
from apps.transit.services.coordinate_ride_measurement_service import (
    RIDE_MEASUREMENT_BATCH_SIZE,
    measure_journey_rides,
)
from apps.transit.services.coordinate_route_matching_service import (
    MINIMUM_COORDINATE_RIDE_DISTANCE_METERS,
    CoordinateRouteMatchingService,
    RideKey,
    RouteEndpointPosition,
    RoutePosition,
    validate_distance,
)
from apps.transit.services.directional_transfer_search import (
    INDEXED_REQUEST_BATCH_SIZE,
    MAX_CONNECTION_BYTES,
    MAX_CONNECTION_RECORDS,
    DirectionalConnectionReadLimit,
    DirectionalSearchProgress,
    DirectionalTransferSearch,
)
from apps.transit.services.prepared_route_service import prepared_route, usable_route_geometries
from apps.transit.services.route_connection_service import (
    MAXIMUM_PROVISIONAL_TRANSFER_DISTANCE_METERS,
    RouteConnection,
    RouteConnectionBudgetExceeded,
    RouteConnectionDiscoveryProgress,
    RouteConnectionService,
    TransferValidationStatus,
)
from apps.transit.services.transfer_connection_cache_service import transfer_connections

if TYPE_CHECKING:
    from apps.transit.services.connection_graph_reader import ConnectionGraphReader

MAXIMUM_SUPPORTED_TRANSFERS = 2


@dataclass
class CoordinateJourneySearchProgress:
    """Record viable expansion by depth and whether the search stopped early."""

    incomplete_reason: str | None = None
    nearby_origin_variants: int = 0
    nearby_destination_variants: int = 0
    destination_options: dict[int, int] = field(default_factory=lambda: defaultdict(int))
    transfer_options: dict[int, int] = field(default_factory=lambda: defaultdict(int))
    suffix_links_checked: int = 0
    connection_discovery: RouteConnectionDiscoveryProgress = field(
        default_factory=RouteConnectionDiscoveryProgress,
    )
    ride_measurement_cancelled: bool = False
    directional: DirectionalSearchProgress | None = None


@dataclass(frozen=True)
class CoordinateJourneySearchLimits:
    """Bound search work and score experimental itineraries in distance units."""

    max_transfers: int = MAXIMUM_SUPPORTED_TRANSFERS
    maximum_access_distance_meters: float = DIRECT_ROUTE_SEARCH_RADIUS_METERS
    maximum_egress_distance_meters: float = DIRECT_ROUTE_SEARCH_RADIUS_METERS
    maximum_provisional_transfer_distance_meters: float = MAXIMUM_PROVISIONAL_TRANSFER_DISTANCE_METERS
    minimum_ride_distance_meters: float = MINIMUM_COORDINATE_RIDE_DISTANCE_METERS
    transfer_penalty_meters: float = TRANSFER_PENALTY_METERS
    maximum_journeys: int = 20
    maximum_search_work: int = 20_000

    def validate(self):
        """Check the configured depth, candidate limits, and distance weights."""
        if (
            type(self.max_transfers) is not int
            or not 0 <= self.max_transfers <= MAXIMUM_SUPPORTED_TRANSFERS
        ):
            raise ValidationError({
                "max_transfers": f"Provide an integer from 0 to {MAXIMUM_SUPPORTED_TRANSFERS}.",
            })
        for field, limit in (
            ("maximum_journeys", self.maximum_journeys),
            ("maximum_search_work", self.maximum_search_work),
        ):
            if type(limit) is not int or limit < 1:
                raise ValidationError({field: "Provide a positive integer."})
        for field, distance in (
            ("maximum_access_distance_meters", self.maximum_access_distance_meters),
            ("maximum_egress_distance_meters", self.maximum_egress_distance_meters),
            (
                "maximum_provisional_transfer_distance_meters",
                self.maximum_provisional_transfer_distance_meters,
            ),
            ("minimum_ride_distance_meters", self.minimum_ride_distance_meters),
        ):
            validate_distance(field, distance)
        if (
            not math.isfinite(self.transfer_penalty_meters)
            or self.transfer_penalty_meters < 0
        ):
            raise ValidationError({"transfer_penalty_meters": "Provide a finite, nonnegative penalty."})


@dataclass(frozen=True)
class CoordinateRideLeg:
    """A measured jeepney ride with geometric boarding and alighting positions."""

    variant_id: int
    jeepney_route_code: str
    boarding_position: RoutePosition
    alighting_position: RoutePosition
    ride_geometry: LineString
    ride_distance_meters: float


@dataclass(frozen=True)
class CoordinateJeepneyJourney:
    """An internal itinerary whose access and transfer distances are straight-line estimates."""

    ride_legs: tuple[CoordinateRideLeg, ...]
    transfers: tuple[RouteConnection, ...]
    access_distance_meters: float
    transfer_distance_meters: float
    egress_distance_meters: float
    approximate_total_walking_distance_meters: float
    total_ride_distance_meters: float
    transfer_penalty_meters: float
    ranking_cost_meters: float

    @property
    def transfer_count(self) -> int:
        """Count transitions between consecutive ride legs."""
        return len(self.transfers)

    @property
    def has_provisional_transfers(self) -> bool:
        """Indicate whether the itinerary includes any unchecked pedestrian connections."""
        return any(
            transfer.validation_status is TransferValidationStatus.PROVISIONAL
            for transfer in self.transfers
        )

    @property
    def walking_cost_meters(self) -> float:
        """Return the part of the ranking cost spent on foot."""
        return (
            self.ranking_cost_meters
            - self.total_ride_distance_meters * RIDE_COST_PER_METER
            - self.transfer_penalty_meters
        )

    @property
    def estimated_minutes(self) -> float:
        """Estimate door-to-door time, including the first wait, for comparison only."""
        return self.ranking_cost_meters / STRAIGHT_LINE_WALKING_METERS_PER_MINUTE + BOARDING_WAIT_MINUTES


def journey_ranking_cost_meters(
    *,
    walking_distance_meters: float,
    ride_distance_meters: float,
    transfer_penalty_meters: float,
) -> float:
    """Combine walking, riding and transfers as equivalent walking meters."""
    return (
        walking_distance_meters
        + ride_distance_meters * RIDE_COST_PER_METER
        + transfer_penalty_meters
    )


# About one millimeter, which absorbs rounding but not a different position.
POSITION_TOLERANCE_DEGREES = 1e-8


@dataclass(frozen=True)
class _RideRequest:
    """A pair of ordered positions awaiting a shared PostGIS ride measurement."""

    variant_id: int
    boarding: RoutePosition
    alighting: RoutePosition

    @property
    def key(self) -> RideKey:
        """Identify a ride by variant and fractions on the supplied geometry."""
        return (self.variant_id, self.boarding.fraction, self.alighting.fraction)


@dataclass(frozen=True)
class _SearchState:
    """Track previously completed rides and the current boarding position."""

    variant_id: int
    boarding: RoutePosition
    access_distance_meters: float
    rides: tuple[_RideRequest, ...] = ()
    transfers: tuple[RouteConnection, ...] = ()


@dataclass(frozen=True)
class _JourneyRequest:
    """A complete itinerary to measure and rank."""

    rides: tuple[_RideRequest, ...]
    transfers: tuple[RouteConnection, ...]
    access_distance_meters: float
    egress_distance_meters: float


class _RouteChecks:
    """Check connections against their routes, reading each geometry once per search."""

    def __init__(self, routes: Mapping[int, LineString]):
        self.routes = routes
        self._prepared = {}
        self._same = {}

    def same_geometry(self, source: int, target: int) -> bool:
        """Compare a pair of routes once instead of once for each connection."""
        pair = (source, target)
        if pair not in self._same:
            self._same[pair] = self.routes[source].equals_exact(self.routes[target])
        return self._same[pair]

    def _expected(self, variant_id: int, fraction: float) -> tuple[float, float]:
        """Return where a fraction lies on the current line."""
        if variant_id not in self._prepared:
            self._prepared[variant_id] = prepared_route(self.routes[variant_id])
        return self._prepared[variant_id].at(fraction)

    def matches(self, position: RoutePosition, variant_id: int) -> bool:
        """Discard supplied positions that disagree with their current line and fraction."""
        if not 0 <= position.fraction <= 1:
            return False
        coordinates = getattr(position, "coordinates", None)
        if coordinates is None:
            point = position.point
            if (
                not isinstance(point, Point)
                or point.srid != 4326
                or point.empty
                or point.hasz
            ):
                return False
            coordinates = point.coords
        return math.dist(coordinates, self._expected(variant_id, position.fraction)) <= POSITION_TOLERANCE_DEGREES


def _eligible_connections(
    *,
    candidates: Iterable[RouteConnection],
    routes: Mapping[int, LineString],
    route_codes: Mapping[int, str],
    limits: CoordinateJourneySearchLimits,
    allow_provisional_transfers: bool,
    checks: _RouteChecks | None = None,
) -> dict[int, list[RouteConnection]]:
    """Resolve duplicate evidence and index usable directed connections by source."""
    if checks is None:
        checks = _RouteChecks(routes)
    status_priority = {
        TransferValidationStatus.PROVISIONAL: 0,
        TransferValidationStatus.PEDESTRIAN_VALIDATED: 1,
        TransferValidationStatus.NON_WALKABLE: 2,
    }
    unique = {}
    for candidate in candidates:
        source = candidate.from_variant_id
        target = candidate.to_variant_id
        distance = candidate.straight_line_distance_meters
        if (
            source not in routes
            or target not in routes
            or route_codes[source] == route_codes[target]
            or checks.same_geometry(source, target)
            or not isinstance(candidate.validation_status, TransferValidationStatus)
            or not math.isfinite(distance)
            or distance < 0
            or not 0 < candidate.alighting_position.fraction <= 1
            or not 0 <= candidate.boarding_position.fraction < 1
            or not checks.matches(candidate.alighting_position, source)
            or not checks.matches(candidate.boarding_position, target)
        ):
            continue

        key = (
            source,
            target,
            round(candidate.alighting_position.fraction, 12),
            round(candidate.boarding_position.fraction, 12),
        )
        # Blocked evidence wins even if the same connection also carries provisional or approved evidence.
        candidate_order = (
            -status_priority[candidate.validation_status],
            distance,
            candidate.alighting_position.fraction,
            candidate.boarding_position.fraction,
        )
        if key not in unique or candidate_order < unique[key][0]:
            unique[key] = (candidate_order, candidate)

    outgoing = defaultdict(list)
    for key in sorted(unique):
        candidate = unique[key][1]
        if candidate.validation_status is TransferValidationStatus.NON_WALKABLE:
            continue
        if (
            candidate.validation_status is TransferValidationStatus.PROVISIONAL
            and (
                not allow_provisional_transfers
                or candidate.straight_line_distance_meters > limits.maximum_provisional_transfer_distance_meters
            )
        ):
            continue
        outgoing[candidate.from_variant_id].append(candidate)
    return outgoing


def _journey_requests(
    *,
    positions: Iterable[RouteEndpointPosition],
    outgoing: Mapping[int, list[RouteConnection]],
    route_codes: Mapping[int, str],
    limits: CoordinateJourneySearchLimits,
    progress: CoordinateJourneySearchProgress,
    minimum_transfers: int = 0,
) -> Iterator[_JourneyRequest]:
    """Explore only paths with a directionally reachable suffix."""
    origins = []
    destinations = defaultdict(list)
    for position in positions:
        if position.is_boarding:
            origins.append(_SearchState(
                variant_id=position.variant_id,
                boarding=position.position,
                access_distance_meters=position.distance_meters,
            ))
        else:
            destinations[position.variant_id].append(position)

    for options in destinations.values():
        options.sort(key=lambda endpoint: endpoint.position.fraction)
    destination_fractions = {
        variant_id: tuple(option.position.fraction for option in options)
        for variant_id, options in destinations.items()
    }

    @cache
    def suffix_options(variant_id, remaining, visited_codes):
        # The latest possible alighting fraction bounds every feasible boarding.
        # The bound ignores minimum distance, which is checked on the sliced rides.
        if remaining == 0:
            return destination_fractions.get(variant_id, ()), ()
        links = []
        for link in outgoing.get(variant_id, ()):
            progress.suffix_links_checked += 1
            target_code = route_codes[link.to_variant_id]
            if target_code in visited_codes:
                continue
            fractions, _ = suffix_options(
                link.to_variant_id,
                remaining - 1,
                visited_codes | {target_code},
            )
            if (
                fractions
                and link.boarding_position.fraction < fractions[-1]
            ):
                links.append(link)
        links.sort(key=lambda link: link.alighting_position.fraction)
        return tuple(link.alighting_position.fraction for link in links), links

    explored = (
        sum(progress.destination_options.values())
        + sum(progress.transfer_options.values())
    )

    def charge(counter, depth):
        nonlocal explored
        if explored >= limits.maximum_search_work:
            progress.incomplete_reason = "candidate_budget"
            return False
        explored += 1
        counter[depth] += 1
        return True

    def explore(state, remaining, visited_codes):
        fractions, links = suffix_options(state.variant_id, remaining, visited_codes)
        start = bisect_right(fractions, state.boarding.fraction)
        depth = len(state.transfers)
        if remaining == 0:
            for index in range(start, len(fractions)):
                if not charge(progress.destination_options, depth):
                    return
                destination = destinations[state.variant_id][index]
                ride = _RideRequest(
                    variant_id=state.variant_id,
                    boarding=state.boarding,
                    alighting=destination.position,
                )
                yield _JourneyRequest(
                    rides=(*state.rides, ride),
                    transfers=state.transfers,
                    access_distance_meters=state.access_distance_meters,
                    egress_distance_meters=destination.distance_meters,
                )
            return

        for index in range(start, len(links)):
            if not charge(progress.transfer_options, depth):
                return
            link = links[index]
            ride = _RideRequest(
                variant_id=state.variant_id,
                boarding=state.boarding,
                alighting=link.alighting_position,
            )
            next_state = _SearchState(
                variant_id=link.to_variant_id,
                boarding=link.boarding_position,
                access_distance_meters=state.access_distance_meters,
                rides=(*state.rides, ride),
                transfers=(*state.transfers, link),
            )
            yield from explore(
                next_state,
                remaining - 1,
                visited_codes | {route_codes[link.to_variant_id]},
            )
            if progress.incomplete_reason == "candidate_budget":
                return

    # Finish the shallower stages first so an incomplete search can return them.
    for count in range(minimum_transfers, limits.max_transfers + 1):
        for state in origins:
            yield from explore(state, count, frozenset({route_codes[state.variant_id]}))
            if progress.incomplete_reason == "candidate_budget":
                return


def _indexed_transfer_requests(
    *,
    index: "ConnectionGraphReader",
    positions,
    routes,
    route_codes,
    limits,
    allow_provisional_transfers,
    progress,
):
    """Read each relevant pair once and construct requests from forward paths."""
    stats = progress.directional
    checks = _RouteChecks(routes)

    def read_pair(
        source,
        target,
        **bounds,
    ):
        """Bound block reads and reuse connections that already passed the evidence checks."""
        block = index.block(source, target)
        if (
            stats.connection_records_read + block.count > MAX_CONNECTION_RECORDS
            or stats.connection_bytes_read + block.length > MAX_CONNECTION_BYTES
        ):
            raise DirectionalConnectionReadLimit
        stats.connection_blocks_read += 1
        stats.connection_records_read += block.count
        stats.connection_bytes_read += block.length

        def load():
            """Check the whole pair once, because its bounds differ between searches."""
            return _eligible_connections(
                candidates=index.connections(source, target),
                routes=routes,
                route_codes=route_codes,
                limits=limits,
                allow_provisional_transfers=allow_provisional_transfers,
                checks=checks,
            ).get(source, [])

        # A new graph, block, route line or limit gives a new key, so old connections are never used.
        key = (
            index.revision,
            block,
            source,
            target,
            route_codes[source],
            route_codes[target],
            prepared_route(routes[source]),
            prepared_route(routes[target]),
            limits.maximum_provisional_transfer_distance_meters,
            allow_provisional_transfers,
        )
        usable = list(transfer_connections.get(key, load).links(source, target, **bounds))
        stats.connections_reconstructed += len(usable)
        stats.eligible_connections += len(usable)
        return usable

    search = DirectionalTransferSearch(
        positions=positions,
        pairs=index.nonempty_pairs(),
        route_codes=route_codes,
        max_transfers=limits.max_transfers,
        progress=progress,
        read_pair=read_pair,
    )
    for origin, links, destination in search.paths(maximum_search_work=limits.maximum_search_work):
        rides = []
        boarding = origin.position
        for link in links:
            rides.append(_RideRequest(link.from_variant_id, boarding, link.alighting_position))
            boarding = link.boarding_position
        rides.append(_RideRequest(destination.variant_id, boarding, destination.position))
        yield _JourneyRequest(
            rides=tuple(rides),
            transfers=links,
            access_distance_meters=origin.distance_meters,
            egress_distance_meters=destination.distance_meters,
        )


def _measured_journeys(
    *,
    requests: Iterable[_JourneyRequest],
    measurements: Mapping[RideKey, tuple[LineString, float]],
    route_codes: Mapping[int, str],
    transfer_penalty_meters: float,
) -> Iterator[CoordinateJeepneyJourney]:
    """Assemble only complete itineraries whose rides passed the minimum distance."""
    for request in requests:
        if any(ride.key not in measurements for ride in request.rides):
            continue
        legs = tuple(
            CoordinateRideLeg(
                variant_id=ride.variant_id,
                jeepney_route_code=route_codes[ride.variant_id],
                boarding_position=ride.boarding,
                alighting_position=ride.alighting,
                ride_geometry=measurements[ride.key][0],
                ride_distance_meters=measurements[ride.key][1],
            )
            for ride in request.rides
        )
        transfer_distance = sum(
            transfer.straight_line_distance_meters
            for transfer in request.transfers
        )
        walking_distance = (
            request.access_distance_meters
            + transfer_distance
            + request.egress_distance_meters
        )
        transfer_penalty = transfer_penalty_meters * len(request.transfers)
        ride_distance = sum(leg.ride_distance_meters for leg in legs)
        yield CoordinateJeepneyJourney(
            ride_legs=legs,
            transfers=request.transfers,
            access_distance_meters=request.access_distance_meters,
            transfer_distance_meters=transfer_distance,
            egress_distance_meters=request.egress_distance_meters,
            approximate_total_walking_distance_meters=walking_distance,
            total_ride_distance_meters=ride_distance,
            transfer_penalty_meters=transfer_penalty,
            ranking_cost_meters=journey_ranking_cost_meters(
                walking_distance_meters=walking_distance,
                ride_distance_meters=ride_distance,
                transfer_penalty_meters=transfer_penalty,
            ),
        )


def coordinate_journey_rank(
    journey: CoordinateJeepneyJourney,
    *,
    ranking_cost_meters: float | None = None,
):
    """Order complete candidates by travel cost, ride meters, and positional identity."""
    return (
        journey.ranking_cost_meters if ranking_cost_meters is None else ranking_cost_meters,
        journey.total_ride_distance_meters,
        tuple(
            (leg.variant_id, leg.boarding_position.fraction, leg.alighting_position.fraction)
            for leg in journey.ride_legs
        ),
    )


def coordinate_journey_corridor(journey: CoordinateJeepneyJourney):
    """Group close alternatives along the same sequence before applying an experimental shortlist."""
    return (
        tuple(leg.variant_id for leg in journey.ride_legs),
        tuple(
            tuple(round(value, 3) for value in position.point.coords)
            for link in journey.transfers
            for position in (link.alighting_position, link.boarding_position)
        ),
    )


def journey_route_sequence(journey: CoordinateJeepneyJourney) -> tuple[str, ...]:
    """Identify an itinerary by the route codes that a passenger sees."""
    return tuple(leg.jeepney_route_code for leg in journey.ride_legs)


def _diverse_journeys(
    ranked: Iterable[CoordinateJeepneyJourney],
    limit: int,
    group: Callable[[CoordinateJeepneyJourney], Hashable],
) -> list[CoordinateJeepneyJourney]:
    """Keep a representative per group before filling remaining result slots."""
    representatives = {}
    alternatives = []
    for journey in ranked:
        key = group(journey)
        if key in representatives:
            alternatives.append(journey)
        else:
            representatives[key] = journey
            if len(representatives) == limit:
                return list(representatives.values())
    return [*representatives.values(), *alternatives][:limit]


def _shortlist(
    journeys,
    *,
    limit,
    diversify_corridors,
    separate_direct_journeys,
):
    """Rank journeys and keep distinct route sequences in the separate direct and transfer pools."""
    if separate_direct_journeys:
        ranked = sorted(journeys, key=coordinate_journey_rank)
        return [
            *_diverse_journeys(
                (journey for journey in ranked if not journey.transfers),
                limit,
                journey_route_sequence,
            ),
            *_diverse_journeys(
                (journey for journey in ranked if journey.transfers),
                limit,
                journey_route_sequence,
            ),
        ]
    if diversify_corridors:
        return _diverse_journeys(
            sorted(journeys, key=coordinate_journey_rank),
            limit,
            coordinate_journey_corridor,
        )
    return nsmallest(limit, journeys, key=coordinate_journey_rank)


class _RideEstimates:
    """Estimate rides from prepared routes, with a limit on the error of each estimate."""

    def __init__(self, routes: Mapping[int, LineString]):
        self._routes = routes
        self._prepared = {}
        self._along = {}

    def _meters_at(self, variant_id, fraction):
        """Reuse a position, because many requests share their transfer spots."""
        key = (variant_id, fraction)
        if key not in self._along:
            if variant_id not in self._prepared:
                self._prepared[variant_id] = prepared_route(self._routes[variant_id])
            self._along[key] = self._prepared[variant_id].meters_at(fraction)
        return self._along[key]

    def limits(self, key: RideKey) -> tuple[float, float]:
        """Return the shortest and longest length that PostGIS can measure for a ride."""
        variant_id, boarding, alighting = key
        meters = self._meters_at(variant_id, alighting) - self._meters_at(variant_id, boarding)
        tolerance = self._prepared[variant_id].tolerance_meters
        return meters - tolerance, meters + tolerance


def _contenders(
    requests: Iterable[tuple[_JourneyRequest, tuple[RideKey, ...]]],
    *,
    ride_limits: Mapping[RideKey, tuple[float, float]],
    route_codes: Mapping[int, str],
    transfer_penalty_meters: float,
    limit: int,
) -> list[_JourneyRequest]:
    """Keep every request that can enter a shortlist of distinct route sequences, best first.

    A request is dropped only when its lowest possible cost is above the highest possible cost of
    enough better ones, so `_shortlist` returns the same journeys as it would for all requests.
    """
    costs = []
    # The highest possible cost of the best request in each route sequence.
    best = {}
    for request, keys in requests:
        walking = request.access_distance_meters + request.egress_distance_meters
        for transfer in request.transfers:
            walking += transfer.straight_line_distance_meters
        shortest = longest = 0.0
        for key in keys:
            low, high = ride_limits[key]
            shortest += low
            longest += high
        lowest, highest = [
            journey_ranking_cost_meters(
                walking_distance_meters=walking,
                ride_distance_meters=meters,
                transfer_penalty_meters=transfer_penalty_meters * len(request.transfers),
            )
            for meters in (shortest, longest)
        ]
        sequence = tuple([route_codes[key[0]] for key in keys])
        costs.append((lowest, highest, sequence, request))
        best[sequence] = min(highest, best.get(sequence, math.inf))

    if len(best) >= limit:
        # Only the best request of each of the best sequences is returned.
        last = nsmallest(limit, best.values())[-1]
        kept = [row for row in costs if row[0] <= min(last, best[row[2]])]
    else:
        # The remaining places go to the next best requests of any sequence.
        last = nsmallest(limit, (row[1] for row in costs))[-1:] or [math.inf]
        kept = [row for row in costs if row[0] <= max(last[0], best[row[2]])]
    return [row[3] for row in sorted(kept, key=lambda row: row[0])]


class CoordinateJourneyService:
    """Search eligible directional routes without treating centerline positions as stops."""

    @staticmethod
    def search(
        *,
        origin: Point,
        destination: Point,
        route_geometries: Mapping[int, LineString],
        route_codes: Mapping[int, str],
        connections: Iterable[RouteConnection] | None = None,
        connection_index: "ConnectionGraphReader | None" = None,
        allow_provisional_transfers: bool = False,
        limits: CoordinateJourneySearchLimits = CoordinateJourneySearchLimits(),
        diversify_corridors: bool = False,
        separate_direct_journeys: bool = False,
        include_access_alternatives: bool = False,
        progress: CoordinateJourneySearchProgress | None = None,
    ) -> list[CoordinateJeepneyJourney]:
        """Rank up to three rides, requiring pedestrian evidence by default for any transfer."""
        limits.validate()
        if connection_index is not None and connections is not None:
            raise ValueError("Supply either an indexed graph or connections.")
        allow_partial = progress is not None
        if progress is None:
            progress = CoordinateJourneySearchProgress()
        routes = usable_route_geometries(route_geometries)
        if any(not route_codes.get(variant_id) for variant_id in routes):
            raise ValidationError({"route_codes": "Provide a route code for each eligible variant."})
        if connection_index is not None:
            progress.directional = DirectionalSearchProgress(stage_status={
                depth: "not_started"
                for depth in range(limits.max_transfers + 1)
            })
            if limits.max_transfers:
                connection_index.validate_network(route_geometries=routes, route_codes=route_codes)
        CoordinateRouteMatchingService._validate_endpoints(origin, destination)
        positions = CoordinateRouteMatchingService.find_endpoint_positions(
            origin=origin,
            destination=destination,
            # A far route has no position to find, so do not send it to the database.
            route_geometries={
                variant_id: geometry
                for variant_id, geometry in routes.items()
                if any(
                    prepared_route(geometry).may_pass_within(*point.coords, meters)
                    for point, meters in (
                        (origin, limits.maximum_access_distance_meters),
                        (destination, limits.maximum_egress_distance_meters),
                    )
                )
            },
            maximum_access_distance_meters=limits.maximum_access_distance_meters,
            maximum_egress_distance_meters=limits.maximum_egress_distance_meters,
            include_access_alternatives=include_access_alternatives,
        )
        progress.nearby_origin_variants = len({
            position.variant_id
            for position in positions
            if position.is_boarding
        })
        progress.nearby_destination_variants = len({
            position.variant_id
            for position in positions
            if not position.is_boarding
        })
        if not progress.nearby_origin_variants or not progress.nearby_destination_variants:
            if progress.directional is not None:
                for depth in progress.directional.stage_status:
                    progress.directional.stage_status[depth] = "complete"
            return []

        measurements = {}
        rejected_rides = set()
        # Rides long enough to use, including those that no measurement was needed for.
        accepted_rides = set()
        estimates = _RideEstimates(routes)

        def record_rides():
            """Report how many distinct rides were checked."""
            if progress.directional is not None:
                progress.directional.measured_ride_keys = len(accepted_rides)
                progress.directional.rejected_ride_keys = len(rejected_rides)

        def measure_rides(keys):
            """Measure new rides in batches and recover a cancelled batch."""
            pending = [key for key in keys if key not in measurements and key not in rejected_rides]
            for batch in batched(pending, RIDE_MEASUREMENT_BATCH_SIZE):
                try:
                    with transaction.atomic():
                        measured = measure_journey_rides(
                            route_geometries=routes,
                            rides=batch,
                            minimum_ride_distance_meters=limits.minimum_ride_distance_meters,
                        )
                except OperationalError as error:
                    if getattr(error.__cause__, "sqlstate", None) != "57014" or not allow_partial:
                        raise
                    progress.ride_measurement_cancelled = True
                    # The v1 contract represents interrupted candidate evaluation
                    # with its existing candidate-budget reason.
                    if progress.incomplete_reason is None:
                        progress.incomplete_reason = "candidate_budget"
                    break
                measurements.update(measured)
                accepted_rides.update(measured)
                # Only a successful batch proves that an omitted ride was rejected.
                rejected_rides.update(key for key in batch if key not in measured)

        def count_validated(items):
            """Report complete itineraries whose rides are all long enough."""
            if progress.directional is not None:
                for item in items:
                    progress.directional.validated_journeys[len(item.transfers)] += 1

        def shortlist_requests(requests):
            """Rule out requests by estimate, so that only possible results are measured."""
            candidates = [(request, tuple([ride.key for ride in request.rides])) for request in requests]
            minimum = limits.minimum_ride_distance_meters
            ride_limits = {
                key: estimates.limits(key)
                for key in dict.fromkeys(key for _, keys in candidates for key in keys)
            }
            # An estimate this close to the minimum cannot decide, so measure those rides first.
            measure_rides([key for key, (low, high) in ride_limits.items() if low < minimum <= high])
            rejected_rides.update(key for key, (_, high) in ride_limits.items() if high < minimum)
            accepted_rides.update(key for key, (low, _) in ride_limits.items() if low >= minimum)
            valid = [
                candidate
                for candidate in candidates
                if accepted_rides.issuperset(candidate[1])
            ]
            count_validated(request for request, _ in valid)
            record_rides()
            return _contenders(
                valid,
                ride_limits=ride_limits,
                route_codes=route_codes,
                transfer_penalty_meters=limits.transfer_penalty_meters,
                limit=limits.maximum_journeys,
            )

        def measure_requests(requests):
            """Return the complete itineraries with exact lengths, reusing earlier measurements."""
            measure_rides(dict.fromkeys(ride.key for request in requests for ride in request.rides))
            record_rides()
            return list(_measured_journeys(
                requests=requests,
                measurements=measurements,
                route_codes=route_codes,
                transfer_penalty_meters=limits.transfer_penalty_meters,
            ))

        direct_requests = list(_journey_requests(
            positions=positions,
            outgoing={},
            route_codes=route_codes,
            limits=replace(limits, max_transfers=0),
            progress=progress,
        ))
        journeys = measure_requests(direct_requests)
        count_validated(journeys)
        if progress.directional is not None:
            progress.directional.stage_status[0] = (
                "partial" if progress.incomplete_reason else "complete"
            )
        if progress.incomplete_reason == "candidate_budget" and not allow_partial:
            raise ValidationError({"search": "The itinerary search exceeded its candidate budget."})

        if (
            limits.max_transfers
            and connections is None
            and connection_index is None
            and allow_provisional_transfers
            and progress.incomplete_reason is None
        ):
            try:
                # Recover a cancelled SQL statement inside its own savepoint so
                # a caller's surrounding transaction remains usable.
                with transaction.atomic():
                    connections = RouteConnectionService.discover(
                        route_geometries=routes,
                        route_codes=route_codes,
                        maximum_transfer_distance_meters=limits.maximum_provisional_transfer_distance_meters,
                        progress=progress.connection_discovery,
                    )
            except RouteConnectionBudgetExceeded as error:
                if progress.connection_discovery.stop_reason is None:
                    progress.connection_discovery.stop_reason = error.reason
                if not allow_partial:
                    raise
                progress.incomplete_reason = "connection_budget"
            except OperationalError as error:
                if getattr(error.__cause__, "sqlstate", None) != "57014":
                    raise
                progress.connection_discovery.stop_reason = "sql_cancelled"
                if not allow_partial:
                    raise
                # Preserve the v1 incomplete-coverage enum. Internal telemetry
                # distinguishes SQL cancellation from pair/grid budget limits.
                progress.incomplete_reason = "connection_budget"

        outgoing = {}
        if (
            limits.max_transfers
            and connections is not None
            and progress.incomplete_reason is None
        ):
            outgoing = _eligible_connections(
                candidates=connections,
                routes=routes,
                route_codes=route_codes,
                limits=limits,
                allow_provisional_transfers=allow_provisional_transfers,
            )

        if outgoing and progress.incomplete_reason is None:
            requests = list(_journey_requests(
                positions=positions,
                outgoing=outgoing,
                route_codes=route_codes,
                limits=limits,
                progress=progress,
                minimum_transfers=1,
            ))
            if progress.incomplete_reason == "candidate_budget" and not allow_partial:
                raise ValidationError({"search": "The itinerary search exceeded its candidate budget."})
            if separate_direct_journeys:
                requests = shortlist_requests(requests)
            journeys.extend(measure_requests(requests))
        if (
            connection_index is not None
            and limits.max_transfers
            and progress.incomplete_reason is None
        ):
            requests = _indexed_transfer_requests(
                index=connection_index,
                positions=positions,
                routes=routes,
                route_codes={variant_id: route_codes[variant_id] for variant_id in routes},
                limits=limits,
                allow_provisional_transfers=allow_provisional_transfers,
                progress=progress,
            )
            if separate_direct_journeys:
                requests = shortlist_requests(requests)
            for batch in batched(requests, INDEXED_REQUEST_BATCH_SIZE):
                measured = measure_requests(batch)
                if not separate_direct_journeys:
                    count_validated(measured)
                journeys.extend(measured)
                # New results can only improve a corridor representative or add
                # a competitor, so a discarded result cannot reenter the shortlist.
                journeys = _shortlist(
                    journeys,
                    limit=limits.maximum_journeys,
                    diversify_corridors=diversify_corridors,
                    separate_direct_journeys=separate_direct_journeys,
                )
                if progress.ride_measurement_cancelled:
                    for depth in {len(request.transfers) for request in batch}:
                        progress.directional.stage_status[depth] = "partial"
                    break
            if progress.incomplete_reason is not None and not allow_partial:
                raise ValidationError({"search": "The indexed itinerary search was incomplete."})
        return _shortlist(
            journeys,
            limit=limits.maximum_journeys,
            diversify_corridors=diversify_corridors,
            separate_direct_journeys=separate_direct_journeys,
        )
