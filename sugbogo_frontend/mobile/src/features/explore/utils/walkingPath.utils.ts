import type {
  ItineraryCoordinate,
  ItineraryDetail,
  ItineraryTotals,
  ItineraryWalk,
  ItineraryWalkingPath,
} from "../types/experimentalItinerary.types";
import { formatJourneyDistance } from "./directJourney.utils";
import { decodeGooglePolyline } from "./roadRoute.utils";

/** Shorter walks end within sight of the spot, so directions would not help. */
const MINIMUM_GUIDED_WALK_METERS = 50;

export type WalkingPath = {
  coordinates: ItineraryCoordinate[];
  distanceMeters: number;
  durationSeconds: number;
  warnings: string[];
};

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
    walk.straight_line_distance_meters >= MINIMUM_GUIDED_WALK_METERS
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

/** Describe a walk by its mapped path, or by an approximate straight line. */
export function formatWalk(walk: ItineraryWalk, path?: WalkingPath | null) {
  if (!path)
    return `Walk about ${formatJourneyDistance(walk.straight_line_distance_meters)}`;
  const minutes = Math.max(1, Math.ceil(path.durationSeconds / 60));
  return `Walk ${formatJourneyDistance(path.distanceMeters)} (${minutes} min)`;
}

/** Replace the estimates in the trip totals with the walking paths loaded so far. */
export function totalsWithPaths(
  detail: ItineraryDetail,
  paths: (WalkingPath | null)[],
): ItineraryTotals {
  const { totals } = detail;
  let meters = totals.straight_line_walking_distance_meters;
  let extraMinutes = 0;
  journeyWalks(detail).forEach((walk, index) => {
    const path = paths[index];
    if (!path) return;
    meters += path.distanceMeters - walk.straight_line_distance_meters;
    if (walk.estimated_minutes !== undefined)
      extraMinutes += path.durationSeconds / 60 - walk.estimated_minutes;
  });
  return {
    ...totals,
    straight_line_walking_distance_meters: meters,
    estimated_minutes:
      totals.estimated_minutes &&
      Math.max(1, Math.round(totals.estimated_minutes + extraMinutes)),
  };
}
