import type {
  ItineraryCoordinate,
  ItineraryDetail,
  ItinerarySearchResult,
  ItineraryTotals,
  ItineraryWalk,
  ItineraryWalkingPath,
} from "../types/experimentalItinerary.types";
import { formatJourneyDistance, formatTripTime } from "./directJourney.utils";
import { decodeGooglePolyline } from "./roadRoute.utils";

/** Shorter walks end within sight of the spot, so directions would not help. */
const MINIMUM_GUIDED_WALK_METERS = 50;
/** Our map is enough for a shorter walk, so a link to another app would only add clutter. */
const MINIMUM_LINKED_WALK_METERS = 200;
/** Streets are longer than straight lines. The server's trip times use the same factor. */
const WALKING_DETOUR_FACTOR = 1.3;

/** Prepares the passenger for a different route in Google Maps. */
export const FOOTPATH_NOTE =
  "Uses small footpaths. Google Maps may show a longer route.";

export type WalkingPath = {
  coordinates: ItineraryCoordinate[];
  distanceMeters: number;
  durationSeconds: number;
  warnings: string[];
  usesFootpaths: boolean;
};

/** Return the distance along streets, or estimate it for an older server. */
export function walkingMeters(
  walk: Pick<
    ItineraryWalk,
    "walking_distance_meters" | "straight_line_distance_meters"
  >,
) {
  return (
    walk.walking_distance_meters ??
    walk.straight_line_distance_meters * WALKING_DETOUR_FACTOR
  );
}

/** Return the distance of all walks in a trip along streets. */
export function totalWalkingMeters(totals: ItineraryTotals) {
  return walkingMeters({
    walking_distance_meters: totals.walking_distance_meters,
    straight_line_distance_meters: totals.straight_line_walking_distance_meters,
  });
}

/** List every walk in travel order: to the first ride, between rides, then to the destination. */
export function journeyWalks(detail: ItineraryDetail) {
  return [
    detail.access_walk,
    ...detail.transfers.map((transfer) => transfer.walk),
    detail.egress_walk,
  ];
}

/** Decide whether a walk is long enough to need directions. */
export function isGuidedWalk(walk: ItineraryWalk) {
  return (
    walk.from !== null &&
    walk.to !== null &&
    walk.status !== "prohibited_access" &&
    (Boolean(walk.path) ||
      walk.straight_line_distance_meters >= MINIMUM_GUIDED_WALK_METERS)
  );
}

/** Decide whether a walk is long enough to offer directions in Google Maps. */
export function isLinkedWalk(walk: ItineraryWalk, path?: WalkingPath | null) {
  return (
    isGuidedWalk(walk) &&
    (path?.distanceMeters ?? walkingMeters(walk)) >= MINIMUM_LINKED_WALK_METERS
  );
}

/** Join a mapped path to both spots, or return null when the server has no usable path. */
export function readWalkingPath(
  walk: Pick<ItineraryWalk, "from" | "to">,
  path: ItineraryWalkingPath,
): WalkingPath | null {
  if (
    !walk.from ||
    !walk.to ||
    !path.encoded_polyline ||
    path.distance_meters === null ||
    path.duration_seconds === null
  )
    return null;
  try {
    return {
      coordinates: [
        walk.from,
        ...decodeGooglePolyline(path.encoded_polyline),
        walk.to,
      ],
      distanceMeters: path.distance_meters,
      durationSeconds: path.duration_seconds,
      warnings: path.warnings,
      usesFootpaths: path.uses_footpaths ?? false,
    };
  } catch {
    return null;
  }
}

/** Return the path for walking the whole trip, or null when only Google Maps can show it. */
export function readSuggestedWalk({
  origin,
  destination,
  walking,
}: ItinerarySearchResult) {
  return walking?.path
    ? readWalkingPath({ from: origin, to: destination }, walking.path)
    : null;
}

/** Give a walk's length by its mapped path, or by an estimate. */
export function walkLength(walk: ItineraryWalk, path?: WalkingPath | null) {
  if (!path) return `about ${formatJourneyDistance(walkingMeters(walk))}`;
  const minutes = Math.max(1, Math.ceil(path.durationSeconds / 60));
  return `${formatJourneyDistance(path.distanceMeters)} (${formatTripTime(minutes)})`;
}

/** Describe a walk by its mapped path, or by an estimate. */
export function formatWalk(walk: ItineraryWalk, path?: WalkingPath | null) {
  return `Walk ${walkLength(walk, path)}`;
}

/** Replace the estimates in the trip totals with the walking paths loaded so far. */
export function totalsWithPaths(
  detail: ItineraryDetail,
  paths: (WalkingPath | null)[],
): ItineraryTotals & { walking_distance_meters: number } {
  const { totals } = detail;
  let meters = totalWalkingMeters(totals);
  let extraMinutes = 0;
  journeyWalks(detail).forEach((walk, index) => {
    const path = paths[index];
    if (!path) return;
    meters += path.distanceMeters - walkingMeters(walk);
    if (walk.estimated_minutes !== undefined)
      extraMinutes += path.durationSeconds / 60 - walk.estimated_minutes;
  });
  return {
    ...totals,
    walking_distance_meters: meters,
    estimated_minutes:
      totals.estimated_minutes &&
      Math.max(1, Math.round(totals.estimated_minutes + extraMinutes)),
  };
}
