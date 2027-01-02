"""Bind experimental itinerary selections to current local transit data."""

import hashlib
import json
import logging
import math
from dataclasses import dataclass, replace
from enum import StrEnum
from itertools import batched, islice, pairwise

from django.conf import settings
from django.contrib.gis.geos import LineString, Point
from django.core import signing
from django.db import connection
from rest_framework.exceptions import APIException, NotFound

from apps.shared.services.google_maps_service import GoogleMapsService, valid_latitude_longitude
from apps.shared.services.google_routes_service import GoogleRoutesService, GoogleWalkingStatus
from apps.transit.constants import (
    STRAIGHT_LINE_WALKING_METERS_PER_MINUTE,
    WALKING_DETOUR_FACTOR,
    WALKING_EFFORT_FACTOR,
    WALKING_METERS_PER_MINUTE,
)
from apps.transit.models import JeepneyRouteVariant
from apps.transit.services.coordinate_journey_service import (
    CoordinateJeepneyJourney,
    CoordinateJourneySearchLimits,
    CoordinateJourneySearchProgress,
    CoordinateJourneyService,
    CoordinateRideLeg,
    coordinate_journey_rank,
    journey_ranking_cost_meters,
    journey_route_sequence,
)
from apps.transit.services.coordinate_ride_measurement_service import (
    RIDE_MEASUREMENT_BATCH_SIZE,
    measure_journey_rides,
)
from apps.transit.services.coordinate_route_matching_service import (
    CoordinateRouteMatchingService,
    RoutePosition,
)
from apps.transit.services.direct_journey_service import DirectJourneyService
from apps.transit.services.named_spot_service import named_ride_keys
from apps.transit.services.pedestrian_access_service import (
    AccessLocationEvidence,
    AccessPermission,
    AccessUse,
    access_location_key,
)
from apps.transit.services.pedestrian_journey_service import (
    PedestrianEvaluationLimits,
    PedestrianJourneyService,
    WalkingEvaluationStatus,
)
from apps.transit.services.place_name_service import (
    LANDMARK_RADIUS_METERS,
    SpotName,
    describe_spot,
)
from apps.transit.services.prepared_route_service import prepared_route, usable_route_geometries
from apps.transit.services.published_transit_read import PublishedTransitRead
from apps.transit.services.ride_landmark_service import (
    choose_ride_heading,
    choose_ride_landmarks,
    heading_name,
    takes_other_streets,
)
from apps.transit.services.route_connection_service import (
    RouteConnection,
    TransferValidationStatus,
)
from apps.transit.services.transfer_graph_publication_service import publication_enabled
from apps.transit.services.walkable_spot_service import RouteLine, WalkableSpots
from apps.transit.services.walking_network_service import WalkingPath, walking_network
from apps.transit.transfer_graph_models import TransferGraphActiveRevision
from apps.explorer_operations.explore_businesses.services.experimental_connection_graph_service import (
    ItineraryGraphUnavailable,
    experimental_connection_index,
)

logger = logging.getLogger(__name__)

SELECTION_SALT = "explorer.experimental-itinerary.v1"
# Opening a trip checks its routes and destination again, so only forgotten searches need to expire.
SELECTION_MAX_AGE_SECONDS = 12 * 60 * 60
WALK_SALT = "explorer.experimental-itinerary-walk.v1"
# A passenger can ask for the final walk long after choosing the trip.
WALK_MAX_AGE_SECONDS = 12 * 60 * 60
EVALUATION_LIMITS = PedestrianEvaluationLimits(provider_request_window_seconds=12)
# Routes are interchangeable when a passenger can wait at one spot for either.
SHARED_STOP_METERS = 30.0
SHARED_RIDE_TOLERANCE = 0.1
MAXIMUM_WALKING_SUGGESTION_MINUTES = 20.0
# Within this walk, hide rides that require at least as much walking as the whole trip.
SHORT_WALK_MINUTES = 5.0
# A shorter ride does not justify the wait for another jeepney. Rides already follow the streets.
WORTHWHILE_RIDE_METERS = SHORT_WALK_MINUTES * WALKING_METERS_PER_MINUTE
# Shorter walks end within sight of the spot. The app uses the same limit.
GUIDED_WALK_METERS = 50.0
# Nearly every walk is within this distance, and a short limit keeps searches fast.
USUAL_WALK_METERS = 2000.0
# A river, a highway or a closed area can turn a short gap into a long walk. Measure those separately.
LONGEST_WALK_METERS = 10_000.0
WALKING_PROVIDER_FAILURES = (
    GoogleWalkingStatus.TIMEOUT,
    GoogleWalkingStatus.QUOTA_OR_BILLING,
    GoogleWalkingStatus.PROVIDER_ERROR,
)


class StaleItinerary(APIException):
    """Require a fresh search when a selected itinerary's inputs change."""

    status_code = 409
    default_code = "stale_itinerary"
    default_detail = "This itinerary has changed. Search again for current options."


class ExpiredItinerary(APIException):
    """Signal a valid selection whose freshness window has elapsed."""

    status_code = 410
    default_code = "expired_itinerary"
    default_detail = "This itinerary selection expired. Search again."


class ItineraryEvidenceUnavailable(APIException):
    """Fail closed if trusted route or access evidence cannot be interpreted."""

    status_code = 503
    default_code = "itinerary_evidence_unavailable"
    default_detail = "Experimental review evidence is temporarily unavailable."


class RouteAlignmentStatus(StrEnum):
    UNREVIEWED = "unreviewed"
    REVIEWED = "reviewed"
    DISPUTED = "disputed"


@dataclass(frozen=True)
class _Variant:
    """Read-only geometry, code and directional labels for this search."""

    geometry: LineString
    code: str
    origin_name: str
    destination_name: str
    revision: str
    alignment_status: RouteAlignmentStatus = RouteAlignmentStatus.UNREVIEWED
    provenance: str | None = None


def _digest(value):
    """Fingerprint stable JSON inputs without storing a provider result."""
    encoded = json.dumps(value, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(encoded).hexdigest()


def _variants(variant_ids=None, *, rejected_geometries=None):
    """Load structural geometry and terminal names used only as display metadata."""
    queryset = JeepneyRouteVariant.objects.order_by("pk")
    if variant_ids is not None:
        queryset = queryset.filter(pk__in=variant_ids)
    rows = list(queryset.values_list(
        "pk",
        "JRV_GEOMETRY",
        "JRT_ID__JRT_CODE",
        "JRV_ORIGIN_ID__TRPT_NAME",
        "JRV_DESTINATION_ID__TRPT_NAME",
    ))
    return _variant_rows(rows, rejected_geometries=rejected_geometries)


def _variant_rows(rows, *, rejected_geometries=None):
    """Use the same per-direction fingerprints for file-backed and pinned graph searches."""
    variants = {}
    saw_row = False
    for variant_id, geometry, code, origin_name, destination_name in rows:
        saw_row = True
        if not isinstance(geometry, LineString) or not prepared_route(geometry).is_valid_path:
            if rejected_geometries is not None:
                rejected_geometries[variant_id] = geometry
            continue
        variants[variant_id] = _Variant(
            geometry=geometry,
            code=code,
            origin_name=origin_name,
            destination_name=destination_name,
            revision=_digest([prepared_route(geometry).hexewkb, code]),
        )
    if saw_row:
        _apply_route_evidence(variants)
    return variants


def _apply_route_evidence(variants):
    """Attach separately supplied provenance and review for the exact stored direction."""
    try:
        records = json.loads(settings.EXPERIMENTAL_ITINERARY_ROUTE_EVIDENCE)
        if not isinstance(records, list):
            raise ValueError
        seen = set()
        for record in records:
            variant_id = record["variant_id"]
            if type(variant_id) is not int or variant_id < 1:
                raise ValueError
            variant = variants.get(variant_id)
            if variant is None or record["geometry_revision"] != variant.revision:
                continue
            alignment = RouteAlignmentStatus(record["alignment_status"])
            provenance = record.get("provenance")
            if (
                variant_id in seen
                or (provenance is not None and (
                    not isinstance(provenance, str) or not provenance.strip()
                ))
                or (alignment is RouteAlignmentStatus.REVIEWED and provenance is None)
            ):
                raise ValueError
            seen.add(variant_id)
            variants[variant_id] = replace(
                variant,
                alignment_status=alignment,
                provenance=provenance,
            )
    except (KeyError, TypeError, ValueError) as error:
        raise ItineraryEvidenceUnavailable() from error


def _journey_alignment(result, variants):
    """A reviewed itinerary requires a reviewed stored direction for every ride."""
    statuses = {
        variants[leg.variant_id].alignment_status
        for leg in result.journey.ride_legs
    }
    if RouteAlignmentStatus.DISPUTED in statuses:
        return RouteAlignmentStatus.DISPUTED
    if statuses == {RouteAlignmentStatus.REVIEWED}:
        return RouteAlignmentStatus.REVIEWED
    return RouteAlignmentStatus.UNREVIEWED


def _readiness(result, variants):
    """Keep vehicle alignment and the pedestrian evaluation independent."""
    alignment = _journey_alignment(result, variants)
    access_verified = result.passenger_ready
    return {
        "route_alignment_status": alignment,
        "passenger_access_verified": access_verified,
        "passenger_ready": alignment is RouteAlignmentStatus.REVIEWED and access_verified,
    }


@dataclass(frozen=True)
class _Walk:
    """The expected length of one walk, and its mapped path when it is long enough to need one."""

    meters: float
    path: WalkingPath | None = None


class _Walks:
    """Measure one request's walks on the street network, or estimate them where it has no path."""

    def __init__(self, origin, destination):
        self.origin = origin
        self.destination = destination
        self._network = walking_network()
        self._reaches = {}

    def reach(self, point, limit=USUAL_WALK_METERS):
        """Return every walk from a point, or None when no mapped street is close."""
        key = point.coords, limit
        if key not in self._reaches:
            self._reaches[key] = self._network.reach(*point.coords, limit)
        return self._reaches[key]

    def _closest_reach(self, start, end):
        """Reuse one measurement around each end of the trip, because streets are walkable both ways."""
        center, other = (end, start) if end == self.destination else (start, end)
        reach = self.reach(center)
        # Walking the whole trip is suggested only when it is short, so it needs no longer measurement.
        if (
            reach
            and not (start == self.origin and end == self.destination)
            and reach.meters_to(*other.coords) == math.inf
        ):
            reach = self.reach(center, LONGEST_WALK_METERS)
        return reach, other

    def meters(self, start, end, straight_meters):
        """Return the walking distance used for trip times."""
        estimate = straight_meters * WALKING_DETOUR_FACTOR
        if start is None or end is None:
            return estimate
        if start != self.origin and end != self.destination and straight_meters < GUIDED_WALK_METERS:
            # Both spots of a transfer are usually at one corner, where mapped lines add false detours.
            return estimate
        reach, other = self._closest_reach(start, end)
        meters = reach.meters_to(*other.coords) if reach else None
        if meters is None:
            return estimate
        return max(reach.maximum_meters, estimate) if meters == math.inf else meters

    def walk(self, start, end, straight_meters):
        """Return the distance with the path to draw. The app asks Google when there is no path."""
        meters = self.meters(start, end, straight_meters)
        if start is None or end is None or meters < GUIDED_WALK_METERS:
            return _Walk(meters)
        reach, other = self._closest_reach(start, end)
        path = reach.path_to(*other.coords) if reach else None
        if path and other == start:
            path = replace(path, points=path.points[::-1])
        return _Walk(meters, path)


def _route_representatives(journeys):
    """Keep the best-ranked candidate for each passenger-visible route sequence."""
    representatives = {}
    for journey in sorted(journeys, key=coordinate_journey_rank):
        representatives.setdefault(journey_route_sequence(journey), journey)
    return list(representatives.values())


@dataclass(frozen=True)
class _RouteChoice:
    """A suggested journey and other routes serving the same stops on each ride."""

    journey: CoordinateJeepneyJourney
    # One mapping of route code to its own ride for each suggested ride.
    alternatives: tuple[dict[str, CoordinateRideLeg], ...]


def _leg_key(leg):
    """Identify one exact ride for signing and lookup."""
    return leg.variant_id, leg.boarding_position.fraction, leg.alighting_position.fraction


def _journey_key(journey):
    """Identify a journey by its exact rides."""
    return tuple(_leg_key(leg) for leg in journey.ride_legs)


def _same_ride(first, second, *, variants, evidence):
    """Require shared stops, similar rides and equal review evidence."""
    longest = max(first.ride_distance_meters, second.ride_distance_meters)
    return (
        _distance(first.boarding_position.point, second.boarding_position.point) <= SHARED_STOP_METERS
        and _distance(first.alighting_position.point, second.alighting_position.point) <= SHARED_STOP_METERS
        and abs(first.ride_distance_meters - second.ride_distance_meters) <= longest * SHARED_RIDE_TOLERANCE
        and variants[first.variant_id].alignment_status is variants[second.variant_id].alignment_status
        and all(
            evidence.get(access_location_key(first.variant_id, before, use))
            == evidence.get(access_location_key(second.variant_id, after, use))
            for before, after, use in (
                (first.boarding_position, second.boarding_position, AccessUse.BOARDING),
                (first.alighting_position, second.alighting_position, AccessUse.ALIGHTING),
            )
        )
    )


def _merge_into(choice, journey, *, variants, evidence):
    """Add an interchangeable route to a choice, or report that it needs its own option."""
    kept = choice.journey.ride_legs
    if len(kept) != len(journey.ride_legs) or not all(
        _same_ride(first, second, variants=variants, evidence=evidence)
        for first, second in zip(kept, journey.ride_legs, strict=True)
    ):
        return False
    new = [
        (index, leg)
        for index, (first, leg) in enumerate(zip(kept, journey.ride_legs, strict=True))
        if (
            leg.jeepney_route_code != first.jeepney_route_code
            and leg.jeepney_route_code not in choice.alternatives[index]
        )
    ]
    if not new:
        return True
    # Two new routes at once would imply pairings that the search never checked.
    if len(new) > 1:
        return False
    index, leg = new[0]
    if any(
        leg.jeepney_route_code == kept[other].jeepney_route_code
        or leg.jeepney_route_code in choice.alternatives[other]
        for other in range(len(kept))
        if other != index
    ):
        return False
    choice.alternatives[index][leg.jeepney_route_code] = leg
    return True


def _route_choices(journeys, *, variants, evidence):
    """Combine ranked routes that a passenger can use interchangeably."""
    choices = []
    for journey in journeys:
        if not any(
            _merge_into(choice, journey, variants=variants, evidence=evidence)
            for choice in choices
        ):
            choices.append(_RouteChoice(journey, tuple({} for _ in journey.ride_legs)))
    return choices


def _without_short_rides(journeys):
    """Hide transfer trips with a ride short enough to walk, unless one is the fastest trip."""
    def is_worthwhile(journey):
        return not journey.transfers or all(
            leg.ride_distance_meters >= WORTHWHILE_RIDE_METERS
            for leg in journey.ride_legs
        )

    fastest = min(
        (journey.ranking_cost_meters for journey in journeys if is_worthwhile(journey)),
        default=math.inf,
    )
    return [
        journey
        for journey in journeys
        if is_worthwhile(journey) or journey.ranking_cost_meters < fastest
    ]


def _suggestion_rank(journey):
    """Order trips by time, counting a walk as more tiring than a ride of the same length."""
    return coordinate_journey_rank(
        journey,
        ranking_cost_meters=(
            journey.ranking_cost_meters
            + journey.walking_cost_meters * (WALKING_EFFORT_FACTOR - 1)
        ),
    )


def _without_needless_transfers(transfers, direct, *, alternatives):
    """Hide trips that leave a jeepney which already goes to the destination.

    A passenger who cannot board that jeepney cannot start the hidden trip either. Trips that can
    start with another route, need less walking or are faster stay.
    """
    def is_needless(journey):
        first = journey.ride_legs[0]
        return not alternatives[_journey_key(journey)][0] and any(
            first.variant_id in {
                leg.variant_id
                for leg in (ride.ride_legs[0], *alternatives[_journey_key(ride)][0].values())
            }
            and _distance(
                first.boarding_position.point,
                ride.ride_legs[0].boarding_position.point,
            ) <= SHARED_STOP_METERS
            and ride.ranking_cost_meters < journey.ranking_cost_meters
            and ride.walking_cost_meters <= journey.walking_cost_meters
            for ride in direct
        )

    return [journey for journey in transfers if not is_needless(journey)]


def _walking_suggestion(distance_meters, walk, options):
    """Offer a short walk and recommend it when no suggested ride is estimated to be faster."""
    minutes = walk.meters / WALKING_METERS_PER_MINUTE
    if minutes > MAXIMUM_WALKING_SUGGESTION_MINUTES:
        return None
    return {
        "straight_line_distance_meters": distance_meters,
        "walking_distance_meters": walk.meters,
        "path": walk.path,
        "estimated_minutes": max(1, math.ceil(minutes)),
        "recommended": all(
            minutes <= option["result"].journey.estimated_minutes
            for option in options
        ),
    }


def _access_evidence(variants):
    """Load independently reviewed, revision-bound evidence supplied by the deployment."""
    try:
        records = json.loads(settings.EXPERIMENTAL_ITINERARY_ACCESS_EVIDENCE)
        if not isinstance(records, list):
            raise ValueError
        evidence = {}
        for record in records:
            variant_id = record["variant_id"]
            variant = variants.get(variant_id)
            if variant is None or record["geometry_revision"] != variant.revision:
                continue
            fraction = record["fraction"]
            use = AccessUse(record["use"])
            permission = AccessPermission(record["permission"])
            verified = record["coordinate_verified"]
            if (
                type(fraction) not in (int, float)
                or not 0 <= fraction <= 1
                or type(verified) is not bool
            ):
                raise ValueError
            latitude = record.get("latitude")
            longitude = record.get("longitude")
            point = None
            if latitude is not None or longitude is not None or verified:
                if not valid_latitude_longitude(latitude, longitude):
                    raise ValueError
                point = Point(longitude, latitude, srid=4326)
            key = (variant_id, round(fraction, 12), use)
            if key in evidence:
                raise ValueError
            evidence[key] = AccessLocationEvidence(
                point=point,
                coordinate_verified=verified,
                permission=permission,
            )
        return evidence
    except (KeyError, TypeError, ValueError) as error:
        raise ItineraryEvidenceUnavailable() from error


def _evidence_revision(evidence, legs, variants):
    """Bind the selection to route alignment and exact boarding and alighting evidence."""
    entries = []
    for variant_id, boarding, alighting in legs:
        variant = variants[variant_id]
        entries.append([variant_id, variant.alignment_status, variant.provenance])
        for fraction, action in ((boarding, AccessUse.BOARDING), (alighting, AccessUse.ALIGHTING)):
            record = evidence.get((variant_id, round(fraction, 12), action))
            if record is not None:
                entries.append([
                    variant_id,
                    fraction,
                    action,
                    record.point.coords if record.point is not None else None,
                    record.coordinate_verified,
                    record.permission,
                ])
    return _digest(entries)


def _distance(start: Point, end: Point):
    """Measure straight-line meters between two geometric positions."""
    return GoogleMapsService.calculate_distance_meters(start.y, start.x, end.y, end.x)


def _geographic_distances(point_pairs):
    """Batch selected access gaps using the search pipeline's geography semantics."""
    with connection.cursor() as cursor:
        cursor.execute(
            """
                SELECT ST_Distance(
                    ST_GeomFromEWKT(start_wkt)::geography,
                    ST_GeomFromEWKT(end_wkt)::geography
                )
                FROM unnest(%s::text[], %s::text[]) WITH ORDINALITY
                    AS points(start_wkt, end_wkt, position)
                ORDER BY position
            """,
            [
                [
                    start.ewkt
                    for start, _ in point_pairs
                ],
                [
                    end.ewkt
                    for _, end in point_pairs
                ],
            ],
        )
        return [
            distance
            for (distance,) in cursor.fetchall()
        ]


def _build_journeys(
    *,
    itineraries,
    variants,
    walks,
    limits,
):
    """Measure itineraries at exact ride positions, or return None for one with an unusable ride."""
    measurements = {}
    for batch in batched(
        dict.fromkeys(key for keys in itineraries for key in keys),
        RIDE_MEASUREMENT_BATCH_SIZE,
    ):
        measurements.update(measure_journey_rides(
            route_geometries={key[0]: variants[key[0]].geometry for key in batch},
            rides=batch,
            minimum_ride_distance_meters=limits.minimum_ride_distance_meters,
        ))
    rides = [
        _build_legs(keys, measurements, variants) if all(key in measurements for key in keys) else None
        for keys in itineraries
    ]
    pairs = [
        _walk_ends(legs, walks.origin, walks.destination)
        for legs in rides
        if legs is not None
    ]
    gaps = iter(_geographic_distances([pair for group in pairs for pair in group]) if pairs else ())
    return [
        _assemble_journey(legs, list(islice(gaps, len(legs) + 1)), walks, limits) if legs is not None else None
        for legs in rides
    ]


def _build_legs(keys, measurements, variants):
    """Create ordered rides from measured slices."""
    legs = []
    for key in keys:
        variant_id, boarding, alighting = key
        line, distance = measurements[key]
        legs.append(CoordinateRideLeg(
            variant_id=variant_id,
            jeepney_route_code=variants[variant_id].code,
            boarding_position=RoutePosition(Point(*line[0], srid=4326), boarding),
            alighting_position=RoutePosition(Point(*line[-1], srid=4326), alighting),
            ride_geometry=line,
            ride_distance_meters=distance,
        ))
    return legs


def _walk_ends(legs, origin, destination):
    """Pair the start and end of every walk in travel order."""
    spots = [
        position.point
        for leg in legs
        for position in (leg.boarding_position, leg.alighting_position)
    ]
    return list(zip([origin, *spots[1::2]], [*spots[::2], destination], strict=True))


def _assemble_journey(legs, gaps, walks, limits):
    """Combine measured rides with the real walks, keeping the straight-line gaps as evidence."""
    transfers = [
        RouteConnection(
            from_variant_id=before.variant_id,
            to_variant_id=after.variant_id,
            alighting_position=before.alighting_position,
            boarding_position=after.boarding_position,
            straight_line_distance_meters=distance,
            validation_status=TransferValidationStatus.PROVISIONAL,
        )
        for (before, after), distance in zip(pairwise(legs), gaps[1:-1], strict=True)
    ]
    access = gaps[0]
    egress = gaps[-1]
    transfer_distance = sum(link.straight_line_distance_meters for link in transfers)
    walking = access + transfer_distance + egress
    walking_meters = sum(
        walks.meters(start, end, gap)
        for (start, end), gap in zip(_walk_ends(legs, walks.origin, walks.destination), gaps, strict=True)
    )
    penalty = limits.transfer_penalty_meters * len(transfers)
    ride_distance = sum(leg.ride_distance_meters for leg in legs)
    return CoordinateJeepneyJourney(
        ride_legs=tuple(legs),
        transfers=tuple(transfers),
        access_distance_meters=access,
        transfer_distance_meters=transfer_distance,
        egress_distance_meters=egress,
        approximate_total_walking_distance_meters=walking,
        total_ride_distance_meters=ride_distance,
        transfer_penalty_meters=penalty,
        ranking_cost_meters=journey_ranking_cost_meters(
            # Ranking costs are expressed in straight-line walking meters.
            walking_distance_meters=walking_meters / WALKING_DETOUR_FACTOR,
            ride_distance_meters=ride_distance,
            transfer_penalty_meters=penalty,
        ),
    )


def _restore_journey(
    *,
    payload,
    variants,
    walks,
):
    """Rebuild only the signed rides and transitions using current checked geometry."""
    (journey,) = _build_journeys(
        itineraries=[[tuple(leg) for leg in payload["legs"]]],
        variants=variants,
        walks=walks,
        limits=CoordinateJourneySearchLimits(max_transfers=payload["max_transfers"]),
    )
    if journey is None:
        raise StaleItinerary()
    return journey


def _at_walkable_spots(journeys, *, variants, evidence, walks, arrival, limits):
    """Move the first and last spots to the places with the shortest walk and ride.

    Search finds routes by straight-line distance, so a spot can look close and still be a long walk
    away. A spot stays when reviewed evidence covers it, or when the merchant chose the drop-off.
    """
    ends = {
        use: WalkableSpots(reach, *center.coords, radius)
        for use, center, radius in (
            (AccessUse.BOARDING, walks.origin, limits.maximum_access_distance_meters),
            (AccessUse.ALIGHTING, walks.destination, limits.maximum_egress_distance_meters),
        )
        if (reach := walks.reach(center))
    }
    lines = {
        variant_id: RouteLine(variants[variant_id].geometry)
        for journey in journeys
        for variant_id in (journey.ride_legs[0].variant_id, journey.ride_legs[-1].variant_id)
    }
    itineraries = []
    for journey in journeys:
        rides = [list(key) for key in _journey_key(journey)]
        for use, index in ((AccessUse.BOARDING, 0), (AccessUse.ALIGHTING, -1)):
            leg = journey.ride_legs[index]
            is_boarding = use is AccessUse.BOARDING
            position = leg.boarding_position if is_boarding else leg.alighting_position
            if (
                use not in ends
                or access_location_key(leg.variant_id, position, use) in evidence
                or not is_boarding
                and arrival
                and _distance(position.point, arrival.BLMK_POINT) <= LANDMARK_RADIUS_METERS
            ):
                continue
            moving, staying = (1, 2) if is_boarding else (2, 1)
            fraction = ends[use].best_fraction(
                leg.variant_id,
                lines[leg.variant_id],
                spot=rides[index][moving],
                other=rides[index][staying],
                minimum_ride_meters=min(WORTHWHILE_RIDE_METERS, leg.ride_distance_meters),
            )
            if fraction is not None:
                rides[index][moving] = fraction
        itineraries.append([tuple(ride) for ride in rides])
    moved = _build_journeys(itineraries=itineraries, variants=variants, walks=walks, limits=limits)
    return [replacement or journey for journey, replacement in zip(journeys, moved, strict=True)]


def _at_named_spots(
    journeys,
    *,
    alternatives,
    variants,
    evidence,
    walks,
    arrival,
    limits,
):
    """Move suggested spots to named places and keep the original journey if a ride no longer works."""
    geometries = {variant_id: variant.geometry for variant_id, variant in variants.items()}
    itineraries = [
        named_ride_keys(
            journey,
            geometries=geometries,
            alternatives=[list(routes.values()) for routes in alternatives[_journey_key(journey)]],
            evidence=evidence,
            origin=walks.origin,
            destination=walks.destination,
            maximum_access_meters=limits.maximum_access_distance_meters,
            maximum_egress_meters=limits.maximum_egress_distance_meters,
            arrival_point=arrival.BLMK_POINT if arrival else None,
        )
        for journey in journeys
    ]
    moved = _build_journeys(
        itineraries=itineraries,
        variants=variants,
        walks=walks,
        limits=limits,
    )
    return [
        (
            journey
            if replacement is None or tuple(keys) == _journey_key(journey)
            else replacement
        )
        for journey, keys, replacement in zip(journeys, itineraries, moved, strict=True)
    ]


def _spot_names(journey, arrival):
    """Describe every spot, using the merchant's landmark for a final drop-off beside it."""
    names = {
        position.point.coords: describe_spot(position.point)
        for leg in journey.ride_legs
        for position in (leg.boarding_position, leg.alighting_position)
    }
    final = journey.ride_legs[-1].alighting_position.point
    if arrival and _distance(final, arrival.BLMK_POINT) <= LANDMARK_RADIUS_METERS:
        current = names[final.coords]
        names[final.coords] = SpotName(
            corner=current.corner if current else None,
            landmark=arrival.BLMK_NAME,
            landmark_point=arrival.BLMK_POINT,
        )
    return names


def _ride_landmarks(journey, *, alternatives, variants, spot_names):
    """Choose the places to look for during each ride, naming each place only once in a trip."""
    used = {name.landmark for name in spot_names.values() if name and name.landmark}
    rides = []
    for leg, others in zip(journey.ride_legs, alternatives, strict=True):
        landmarks = choose_ride_landmarks(
            leg.ride_geometry.coords,
            other_routes=[variants[variant_id].geometry.coords for variant_id in others],
            excluded_names=used,
        )
        used.update(landmark.name for landmark in landmarks.passing)
        if landmarks.get_ready:
            used.add(landmarks.get_ready.name)
        rides.append(landmarks)
    return rides


def _ride_headings(journey, *, alternatives, variants, spot_names):
    """Name a place that the jeepneys of each ride are heading toward."""
    headings = []
    for leg, others in zip(journey.ride_legs, alternatives, strict=True):
        boarding, alighting = (
            spot_names[position.point.coords]
            for position in (leg.boarding_position, leg.alighting_position)
        )
        heading = choose_ride_heading(
            leg.ride_geometry.coords,
            routes=[variants[variant_id].geometry.coords for variant_id in (leg.variant_id, *others)],
            excluded_names={boarding.landmark} if boarding and boarding.landmark else (),
        )
        # Routes that separate right after the drop-off still share the place beside it.
        if heading is None and alighting and (boarding is None or alighting.landmark != boarding.landmark):
            heading = heading_name(alighting.landmark)
        headings.append(heading)
    return headings


def _other_street_codes(journey, *, alternatives, variants):
    """List each ride's interchangeable routes that leave the streets drawn on the map."""
    return [
        [
            variants[variant_id].code
            for variant_id in others
            if takes_other_streets(leg.ride_geometry.coords, variants[variant_id].geometry.coords)
        ]
        for leg, others in zip(journey.ride_legs, alternatives, strict=True)
    ]


def _walk_token(walk, *, business_id, user_id):
    """Sign one walk's endpoints so that its path can be requested later, or return None."""
    if (
        walk.origin is None
        or walk.destination is None
        or walk.status is WalkingEvaluationStatus.PROHIBITED_ACCESS
    ):
        return None
    return signing.dumps(
        {
            "user": user_id,
            "business": business_id,
            "from": walk.origin.coords,
            "to": walk.destination.coords,
        },
        salt=WALK_SALT,
    )


def _current_selection(payload):
    """Reject geometry, destination, or review changes before using the selected positions."""
    business_id = payload["business"]
    try:
        destination, location_id = DirectJourneyService._get_destination_context(business_id)
    except NotFound as error:
        raise StaleItinerary() from error
    if payload["destination"] != _digest([location_id, destination.coords]):
        raise StaleItinerary()

    variants = _variants([variant_id for variant_id, _ in payload["variants"]])
    if payload["variants"] != [[variant_id, variant.revision] for variant_id, variant in variants.items()]:
        raise StaleItinerary()
    evidence = _access_evidence(variants)
    if payload["evidence"] != _evidence_revision(evidence, payload["legs"], variants):
        raise StaleItinerary()
    return destination, location_id, variants, evidence


def _empty_search_reason(
    *,
    origin,
    destination,
    rejected_geometries,
    progress,
    limits,
):
    """Report the stage supported by evidence when no itinerary survived."""
    if progress.incomplete_reason:
        return "search_incomplete", None

    boarding = {}
    alighting = {}
    if rejected_geometries:
        positions = CoordinateRouteMatchingService.find_endpoint_positions(
            origin=origin,
            destination=destination,
            route_geometries=rejected_geometries,
            maximum_access_distance_meters=limits.maximum_access_distance_meters,
            maximum_egress_distance_meters=limits.maximum_egress_distance_meters,
        )
        for position in positions:
            variant_id = position.variant_id
            fraction = position.position.fraction
            if position.is_boarding:
                boarding[variant_id] = min(fraction, boarding.get(variant_id, 1.0))
            else:
                alighting[variant_id] = max(fraction, alighting.get(variant_id, 0.0))

        # Use the longest forward slice on each excluded variant as a witness.
        # These geometries are used only to explain an empty result.
        rejected_rides = {
            (variant_id, boarding[variant_id], alighting[variant_id])
            for variant_id in boarding.keys() & alighting.keys()
            if boarding[variant_id] < alighting[variant_id]
        }
    else:
        rejected_rides = set()

    if not progress.nearby_origin_variants and not boarding:
        return "no_route_near_origin", None
    if not progress.nearby_destination_variants and not alighting:
        return "no_route_near_destination", None
    if (
        not progress.nearby_origin_variants
        or not progress.nearby_destination_variants
        or CoordinateRouteMatchingService.measure_rides(
            route_geometries=rejected_geometries,
            rides=rejected_rides,
            minimum_ride_distance_meters=limits.minimum_ride_distance_meters,
        )
    ):
        return "candidate_excluded_by_validation", "spatial"
    if progress.destination_options:
        return "candidate_excluded_by_validation", "minimum_ride_distance"
    return "no_forward_journey", None


class ExperimentalItineraryService:
    """Search and reopen short-lived experimental itinerary selections."""

    @staticmethod
    def search(
        *,
        business_id,
        user_id,
        latitude,
        longitude,
        max_transfers,
        published_network=None,
    ):
        """Discover diverse geometric candidates before bounded walking evaluation."""
        if published_network is None and publication_enabled():
            try:
                published_network = PublishedTransitRead.load()
            except (TransferGraphActiveRevision.DoesNotExist, ValueError) as error:
                raise ItineraryGraphUnavailable() from error
        origin = Point(longitude, latitude, srid=4326)
        destination, location_id = DirectJourneyService._get_destination_context(business_id)
        rejected_geometries = {}
        if published_network is None:
            variants = _variants(rejected_geometries=rejected_geometries)
        else:
            variants = _variant_rows(
                (
                    (item.variant_id, item.geometry, item.route_code, item.origin_name, item.destination_name)
                    for item in published_network.inventory.directions
                ),
                rejected_geometries=rejected_geometries,
            )
        evidence = _access_evidence(variants)
        limits = CoordinateJourneySearchLimits(max_transfers=max_transfers)
        geometries = usable_route_geometries({
            variant_id: variant.geometry
            for variant_id, variant in variants.items()
        })
        progress = CoordinateJourneySearchProgress()
        route_codes = {
            variant_id: variants[variant_id].code
            for variant_id in geometries
        }
        if published_network is None:
            connection_index = experimental_connection_index(
                route_geometries=geometries,
                route_codes=route_codes,
            )
        else:
            connection_index = published_network.reader
        try:
            geometric = CoordinateJourneyService.search(
                origin=origin,
                destination=destination,
                route_geometries=geometries,
                route_codes=route_codes,
                connection_index=connection_index,
                allow_provisional_transfers=True,
                limits=replace(limits, maximum_journeys=limits.maximum_journeys + 1),
                separate_direct_journeys=True,
                progress=progress,
            )
        except (OSError, ValueError, KeyError) as error:
            if connection_index is None:
                raise
            logger.warning("Local experimental graph read rejected: %s", error)
            raise ItineraryGraphUnavailable() from error
        graph_coverage = {}
        if connection_index is not None:
            graph_coverage = {
                "graph_revision": connection_index.revision,
                "graph_variant_count": connection_index.variant_count,
                "variants_outside_graph": list(connection_index.uncovered_variant_ids),
            }
            if (
                max_transfers
                and connection_index.uncovered_variant_ids
                and progress.nearby_origin_variants
                and progress.nearby_destination_variants
                and progress.incomplete_reason is None
            ):
                # The existing enum also covers unavailable connection coverage.
                # Direct rides still use every eligible managed variant.
                progress.incomplete_reason = "connection_budget"
            logger.info(
                "Experimental indexed search revision=%s outside_graph=%s progress=%s",
                connection_index.revision,
                connection_index.uncovered_variant_ids,
                progress,
            )
        direct_count = sum(
            not journey.transfers
            for journey in geometric
        )
        transfer_count = len(geometric) - direct_count
        geometric_truncated = max(direct_count, transfer_count) > limits.maximum_journeys
        found_journeys = bool(geometric)
        walking_distance = _distance(origin, destination)
        if walking_distance / STRAIGHT_LINE_WALKING_METERS_PER_MINUTE <= SHORT_WALK_MINUTES:
            geometric = [
                journey
                for journey in geometric
                if journey.approximate_total_walking_distance_meters < walking_distance
            ]
        walks = _Walks(origin, destination)
        arrival = DirectJourneyService._get_arrival_landmark(location_id) if geometric else None
        geometric = _at_walkable_spots(
            geometric,
            variants=variants,
            evidence=evidence,
            walks=walks,
            arrival=arrival,
            limits=limits,
        )
        choices = _route_choices(
            _route_representatives(geometric),
            variants=variants,
            evidence=evidence,
        )
        alternatives = {
            _journey_key(choice.journey): choice.alternatives
            for choice in choices
        }
        suggestions = sorted((choice.journey for choice in choices), key=_suggestion_rank)
        direct = [journey for journey in suggestions if not journey.transfers]
        transfers = [journey for journey in suggestions if journey.transfers]
        direct_pool = direct[:limits.maximum_journeys]

        def shortlist(direct_journeys, transfer_journeys):
            return PedestrianJourneyService.evaluate_candidates(
                journeys=transfer_journeys,
                direct_journeys=direct_journeys,
                origin=origin,
                destination=destination,
                access_evidence=evidence,
                evaluate_walking=False,
                evaluation_limits=replace(
                    EVALUATION_LIMITS,
                    maximum_landmark_requests=0,
                ),
            )

        selected = [result.journey for result in shortlist(direct_pool, [])]
        # Compared with the suggested rides only, and early enough for another trip to take the place.
        transfers = _without_needless_transfers(transfers, selected, alternatives=alternatives)
        transfer_pool = transfers[:limits.maximum_journeys]
        selected += [result.journey for result in shortlist([], transfer_pool)]
        named = _at_named_spots(
            selected,
            alternatives=alternatives,
            variants=variants,
            evidence=evidence,
            walks=walks,
            arrival=arrival,
            limits=limits,
        )
        alternatives = {
            _journey_key(after): alternatives[_journey_key(before)]
            for before, after in zip(selected, named, strict=True)
        }
        # Moving a spot changes its ride and walk slightly, so check and rank the final positions.
        # Hidden trips are not replaced, because the next candidates are usually much slower.
        final = _without_short_rides(named)
        evaluated = shortlist(
            [journey for journey in final if not journey.transfers],
            [journey for journey in final if journey.transfers],
        )
        options = []
        evaluated.sort(key=lambda result: _suggestion_rank(result.journey))
        for rank, result in enumerate(evaluated, start=1):
            legs = [list(_leg_key(leg)) for leg in result.journey.ride_legs]
            leg_alternatives = alternatives[_journey_key(result.journey)]
            alternative_ids = [
                [leg.variant_id for leg in routes.values()]
                for routes in leg_alternatives
            ]
            variant_ids = {leg.variant_id for leg in result.journey.ride_legs}.union(*alternative_ids)
            revisions = [
                [variant_id, variants[variant_id].revision]
                for variant_id in sorted(variant_ids)
            ]
            payload = {
                "user": user_id,
                "business": business_id,
                "origin": origin.coords,
                "destination": _digest([location_id, destination.coords]),
                "max_transfers": max_transfers,
                "legs": legs,
                "alternatives": alternative_ids,
                "variants": revisions,
                "evidence": _evidence_revision(evidence, legs, variants),
                "rank": rank,
            }
            options.append({
                "selection": signing.dumps(payload, salt=SELECTION_SALT, compress=True),
                "rank": rank,
                "alternative_routes": [list(routes) for routes in leg_alternatives],
                "result": result,
                "walking_distance_meters": sum(
                    walks.meters(walk.origin, walk.destination, walk.straight_line_distance_meters)
                    for walk in result.walks
                ),
                **_readiness(result, variants),
            })
        reason = validation_stage = None
        if not options and found_journeys:
            reason = "walking_is_shorter"
        elif not options:
            reason, validation_stage = _empty_search_reason(
                origin=origin,
                destination=destination,
                rejected_geometries=rejected_geometries,
                progress=progress,
                limits=limits,
            )
        return {
            "business_id": business_id,
            "origin": origin,
            "destination": destination,
            "max_transfers": max_transfers,
            "options": options,
            "walking": _walking_suggestion(
                walking_distance,
                walks.walk(origin, destination, walking_distance),
                options,
            ),
            "reason": reason,
            "validation_stage": validation_stage,
            "coverage": {
                **graph_coverage,
                "incomplete_reason": progress.incomplete_reason,
                "nearby_origin_variants": progress.nearby_origin_variants,
                "nearby_destination_variants": progress.nearby_destination_variants,
                "variants_excluded_by_spatial_validation": len(rejected_geometries),
                "geometric_candidates_considered": len(direct_pool) + len(transfer_pool),
                "geometric_candidates_truncated": geometric_truncated,
                "candidates_evaluated": len(evaluated),
                "alternatives_unchecked": (
                    progress.incomplete_reason is not None
                    or geometric_truncated
                    or len(direct) + len(transfers) > len(evaluated)
                ),
                "walking_checks_deferred": any(
                    walk.status is WalkingEvaluationStatus.BUDGET_EXHAUSTED
                    for result in evaluated
                    for walk in result.walks
                ),
                "walking_provider_unavailable": any(
                    walk.status in WALKING_PROVIDER_FAILURES
                    for result in evaluated
                    for walk in result.walks
                ),
            },
        }

    @staticmethod
    def detail(
        *,
        business_id,
        user_id,
        selection,
    ):
        """Revalidate and reevaluate a selection without retaining Google content."""
        try:
            payload = signing.loads(selection, salt=SELECTION_SALT, max_age=SELECTION_MAX_AGE_SECONDS)
        except signing.SignatureExpired as error:
            raise ExpiredItinerary() from error
        except (signing.BadSignature, ValueError) as error:
            raise NotFound("Itinerary selection unavailable.") from error
        if payload["user"] != user_id or payload["business"] != business_id:
            raise NotFound("Itinerary selection unavailable.")
        destination, location_id, variants, evidence = _current_selection(payload)
        origin = Point(*payload["origin"], srid=4326)
        walks = _Walks(origin, destination)
        journey = _restore_journey(payload=payload, variants=variants, walks=walks)
        arrival = DirectJourneyService._get_arrival_landmark(location_id)
        spot_names = _spot_names(journey, arrival)
        (result,) = PedestrianJourneyService.evaluate_candidates(
            journeys=[journey],
            origin=origin,
            destination=destination,
            access_evidence=evidence,
            evaluation_limits=EVALUATION_LIMITS,
            evaluate_walking=False,
            named_points={point for point, name in spot_names.items() if name},
        )
        _current_selection(payload)
        # Selections signed before this field was added remain valid until they expire.
        alternatives = payload.get("alternatives") or [[] for _ in payload["legs"]]
        return {
            "business_id": business_id,
            "origin": origin,
            "destination": destination,
            "max_transfers": payload["max_transfers"],
            "rank": payload["rank"],
            "result": result,
            "variants": variants,
            "spot_names": spot_names,
            "walk_tokens": [
                _walk_token(walk, business_id=business_id, user_id=user_id)
                for walk in result.walks
            ],
            "arrival_landmark": (
                DirectJourneyService._serialize_arrival_landmark(arrival) if arrival else None
            ),
            "walks": [
                walks.walk(walk.origin, walk.destination, walk.straight_line_distance_meters)
                for walk in result.walks
            ],
            "alternatives": alternatives,
            "other_street_codes": _other_street_codes(
                journey, alternatives=alternatives, variants=variants,
            ),
            "ride_landmarks": _ride_landmarks(
                journey, alternatives=alternatives, variants=variants, spot_names=spot_names,
            ),
            "ride_headings": _ride_headings(
                journey, alternatives=alternatives, variants=variants, spot_names=spot_names,
            ),
            **_readiness(result, variants),
        }

    @staticmethod
    def walking_path(
        *,
        business_id,
        user_id,
        walk,
    ):
        """Ask Google for one signed walk without storing the path."""
        try:
            payload = signing.loads(walk, salt=WALK_SALT, max_age=WALK_MAX_AGE_SECONDS)
        except signing.SignatureExpired as error:
            raise ExpiredItinerary() from error
        except (signing.BadSignature, ValueError) as error:
            raise NotFound("Itinerary walk unavailable.") from error
        if payload["user"] != user_id or payload["business"] != business_id:
            raise NotFound("Itinerary walk unavailable.")
        origin_longitude, origin_latitude = payload["from"]
        destination_longitude, destination_latitude = payload["to"]
        return GoogleRoutesService.compute_walking_route(
            origin_latitude=origin_latitude,
            origin_longitude=origin_longitude,
            destination_latitude=destination_latitude,
            destination_longitude=destination_longitude,
        )
