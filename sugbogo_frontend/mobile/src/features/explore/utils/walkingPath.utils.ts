import type {
  ItineraryCoordinate,
  ItineraryDetail,
  ItineraryTotals,
  ItineraryWalk,
  ItineraryWalkingPath,
} from "../types/experimentalItinerary.types";
import { formatJourneyDistance, formatTripTime } from "./directJourney.utils";
import { decodeGooglePolyline } from "./roadRoute.utils";

/** Shorter walks end within sight of the spot, so directions would not help. */
const MINIMUM_GUIDED_WALK_METERS = 50;
/** Streets are longer than straight lines. The server's trip times use the same factor. */
const WALKING_DETOUR_FACTOR = 1.3;

export type WalkingPath = {
  coordinates: ItineraryCoordinate[];
  distanceMeters: number;
  durationSeconds: number;
  warnings: string[];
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

/** Join a mapped path to both spots, or return null when the server has no usable path. */
export function readWalkingPath(
  walk: ItineraryWalk,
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
    };
  } catch {
    return null;
  }
}

/** Describe a walk by its mapped path, or by an estimate. */
export function formatWalk(walk: ItineraryWalk, path?: WalkingPath | null) {
  if (!path) return `Walk about ${formatJourneyDistance(walkingMeters(walk))}`;
  const minutes = Math.max(1, Math.ceil(path.durationSeconds / 60));
  return `Walk ${formatJourneyDistance(path.distanceMeters)} (${formatTripTime(minutes)})`;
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
