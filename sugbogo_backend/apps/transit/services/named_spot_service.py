"""Move suggested boarding and drop-off spots a short way along a route to a named place."""

import math
from bisect import bisect_right
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from functools import cache
from itertools import accumulate, pairwise

from django.contrib.gis.geos import LineString, Point

from apps.transit.services.coordinate_journey_service import CoordinateJeepneyJourney, CoordinateRideLeg
from apps.transit.services.coordinate_route_matching_service import RideKey, RoutePosition
from apps.transit.services.pedestrian_access_service import (
    AccessLocationEvidence,
    AccessLocationKey,
    AccessUse,
    access_location_key,
)
from apps.transit.services.place_name_service import (
    CORNER_RADIUS_METERS,
    LANDMARK_RADIUS_METERS,
    Place,
    place_indexes,
    planar_offset,
)

MAXIMUM_SHIFT_METERS = 75.0


@dataclass(frozen=True)
class _Candidate:
    """A route position beside a place, and the distances it costs."""

    fraction: float
    longitude: float
    latitude: float
    shift_meters: float
    gap_meters: float


@dataclass(frozen=True)
class _Step:
    """A vertex of the route section that a spot may move along."""

    fraction: float
    longitude: float
    latitude: float
    traveled_meters: float


class _Section:
    """The part of one route within the allowed shift of a spot.

    Searching only this part keeps a looping route from jumping to another pass of the same street.
    """

    def __init__(self, geometry: LineString, position: RoutePosition):
        self.origin = position.point
        coordinates = geometry.coords
        # Route fractions follow planar degree length, as PostGIS measures them.
        lengths = list(accumulate(
            (math.dist(start, end) for start, end in pairwise(coordinates)),
            initial=0.0,
        ))
        start = _Step(position.fraction, position.point.x, position.point.y, 0.0)
        following = bisect_right(lengths, position.fraction * lengths[-1])
        before = self._walk(start, reversed(range(following)), coordinates, lengths)
        after = self._walk(start, range(following, len(coordinates)), coordinates, lengths)
        self.steps = [*reversed(before), start, *after]

    @staticmethod
    def _walk(start, indexes, coordinates, lengths):
        """Collect vertices in one direction and cut the last segment at the shift limit."""
        steps = []
        current = start
        for index in indexes:
            longitude, latitude = coordinates[index]
            length = math.hypot(*planar_offset(
                longitude, latitude, current.longitude, current.latitude,
            ))
            if not length:
                continue
            step = _Step(
                lengths[index] / lengths[-1],
                longitude,
                latitude,
                current.traveled_meters + length,
            )
            if step.traveled_meters >= MAXIMUM_SHIFT_METERS:
                steps.append(_between(
                    current, step, (MAXIMUM_SHIFT_METERS - current.traveled_meters) / length,
                ))
                break
            steps.append(step)
            current = step
        return steps

    def beside(self, place: Place, radius_meters: float) -> _Candidate | None:
        """Return the closest position to a place when it is within the radius."""
        best = None
        for first, second in pairwise(self.steps):
            east, north = planar_offset(
                second.longitude, second.latitude, first.longitude, first.latitude,
            )
            place_east, place_north = planar_offset(
                place.longitude, place.latitude, first.longitude, first.latitude,
            )
            squared = east * east + north * north
            share = (place_east * east + place_north * north) / squared if squared else 0.0
            step = _between(first, second, min(1.0, max(0.0, share)))
            gap = math.hypot(*planar_offset(
                place.longitude, place.latitude, step.longitude, step.latitude,
            ))
            if gap <= radius_meters and (
                best is None or (gap, step.traveled_meters) < (best.gap_meters, best.shift_meters)
            ):
                best = _Candidate(
                    step.fraction, step.longitude, step.latitude, step.traveled_meters, gap,
                )
        return best


def _between(first, second, share):
    """Interpolate a position between two vertices."""
    return _Step(*(
        start + (end - start) * share
        for start, end in (
            (first.fraction, second.fraction),
            (first.longitude, second.longitude),
            (first.latitude, second.latitude),
            (first.traveled_meters, second.traveled_meters),
        )
    ))


def named_ride_keys(
    journey: CoordinateJeepneyJourney,
    *,
    geometries: Mapping[int, LineString],
    alternatives: Sequence[Collection[CoordinateRideLeg]],
    evidence: Mapping[AccessLocationKey, AccessLocationEvidence],
    origin: Point,
    destination: Point,
    maximum_access_meters: float,
    maximum_egress_meters: float,
    arrival_point: Point | None = None,
) -> list[RideKey]:
    """Return each ride's positions after moving them beside corners or the arrival landmark.

    A spot stays where it is when no named place is close, or when reviewed evidence already covers it.
    `alternatives` holds the rides that a passenger can take instead of each suggested ride.
    """
    corners, _ = place_indexes()
    legs = journey.ride_legs
    fractions = [
        [leg.boarding_position.fraction, leg.alighting_position.fraction]
        for leg in legs
    ]

    def section(index, position, use):
        if access_location_key(legs[index].variant_id, position, use) in evidence:
            return None
        return _Section(geometries[legs[index].variant_id], position)

    @cache
    def alternative_sections(index, use):
        """Follow each interchangeable ride near its own spot, not on another pass of the street."""
        return [
            _Section(
                geometries[leg.variant_id],
                leg.boarding_position if use is AccessUse.BOARDING else leg.alighting_position,
            )
            for leg in alternatives[index]
        ]

    def is_served(index, candidate, use):
        """Check that every interchangeable ride still stops at the new spot."""
        # Both ends of a shorter ride could move past each other.
        if any(leg.ride_distance_meters <= 2 * MAXIMUM_SHIFT_METERS for leg in alternatives[index]):
            return False
        spot = Place(candidate.longitude, candidate.latitude, "")
        return all(
            other.beside(spot, CORNER_RADIUS_METERS)
            for other in alternative_sections(index, use)
        )

    def usable(index, candidate, use, anchor=None, maximum_meters=None):
        within_walk = anchor is None or math.hypot(*planar_offset(
            candidate.longitude, candidate.latitude, anchor.x, anchor.y,
        )) <= maximum_meters
        return within_walk and is_served(index, candidate, use)

    def nearby_corners(position):
        return corners.near(
            position.point.x,
            position.point.y,
            MAXIMUM_SHIFT_METERS + CORNER_RADIUS_METERS,
        )

    def end_spot(index, position, use, anchor, maximum_meters, landmark=None):
        """Move the first boarding or final drop-off spot by the shortest distance."""
        available = section(index, position, use)
        if available is None:
            return position.fraction
        if landmark is not None:
            candidate = available.beside(landmark, LANDMARK_RADIUS_METERS)
            if candidate and usable(index, candidate, use, anchor, maximum_meters):
                return candidate.fraction
        candidates = [
            candidate
            for corner in nearby_corners(position)
            if (candidate := available.beside(corner, CORNER_RADIUS_METERS))
            and usable(index, candidate, use, anchor, maximum_meters)
        ]
        if not candidates:
            return position.fraction
        return min(candidates, key=lambda item: (item.shift_meters, item.gap_meters)).fraction

    fractions[0][0] = end_spot(
        0, legs[0].boarding_position, AccessUse.BOARDING, origin, maximum_access_meters,
    )
    fractions[-1][1] = end_spot(
        len(legs) - 1,
        legs[-1].alighting_position,
        AccessUse.ALIGHTING,
        destination,
        maximum_egress_meters,
        Place(arrival_point.x, arrival_point.y, "") if arrival_point is not None else None,
    )
    for index, (before, after) in enumerate(pairwise(legs)):
        leaving = section(index, before.alighting_position, AccessUse.ALIGHTING)
        joining = section(index + 1, after.boarding_position, AccessUse.BOARDING)
        if leaving is None or joining is None:
            continue
        # Both routes must meet the same corner, or a passenger would change at the wrong one.
        choices = []
        for corner in nearby_corners(before.alighting_position):
            first = leaving.beside(corner, CORNER_RADIUS_METERS)
            second = joining.beside(corner, CORNER_RADIUS_METERS)
            if (
                first
                and second
                and usable(index, first, AccessUse.ALIGHTING)
                and usable(index + 1, second, AccessUse.BOARDING)
            ):
                walk = math.hypot(*planar_offset(
                    first.longitude, first.latitude, second.longitude, second.latitude,
                ))
                choices.append((
                    first.shift_meters + second.shift_meters + walk,
                    first.fraction,
                    second.fraction,
                ))
        if choices:
            _, fractions[index][1], fractions[index + 1][0] = min(choices)
    if any(
        2 * (alighting - boarding) < leg.alighting_position.fraction - leg.boarding_position.fraction
        for leg, (boarding, alighting) in zip(legs, fractions, strict=True)
    ):
        # Both ends of a short ride can move to the same corner. Keep the measured ride instead.
        return [
            (leg.variant_id, leg.boarding_position.fraction, leg.alighting_position.fraction)
            for leg in legs
        ]
    return [
        (leg.variant_id, boarding, alighting)
        for leg, (boarding, alighting) in zip(legs, fractions, strict=True)
    ]
