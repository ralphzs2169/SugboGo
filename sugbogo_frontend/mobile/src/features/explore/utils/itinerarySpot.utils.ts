import type {
  ItineraryAccess,
  ItineraryRide,
  ItineraryRideLandmark,
} from "../types/experimentalItinerary.types";

const READY_DISTANCE_STEP_METERS = 50;

/** Turn "A corner B", the local way to name an intersection, into words visitors know too. */
function describeCorner(corner: string): string {
  const [first, second] = corner.split(" corner ");
  return second ? `the corner of ${first} and ${second}` : corner;
}

/** Name a suggested spot by its street corner, or by a landmark when no corner is close. */
export function spotPhrase(access: ItineraryAccess, fallback: string): string {
  if (access.spot_name?.corner)
    return `at ${describeCorner(access.spot_name.corner)}`;
  const landmark = access.spot_name?.landmark ?? access.landmark?.name;
  return landmark ? `near ${landmark}` : fallback;
}

/** Find the landmark that the steps name for a spot, when its position is known. */
export function spotLandmark(access: ItineraryAccess) {
  const { spot_name: spot, landmark } = access;
  if (spot?.landmark)
    return spot.landmark_location
      ? { name: spot.landmark, location: spot.landmark_location }
      : null;
  // The steps name this one only when the spot has no street corner.
  return landmark && !spot?.corner
    ? { name: landmark.name, location: landmark.location }
    : null;
}

/** Name the place to walk to, without the "at" used when boarding or getting off. */
export function spotDestination(
  access: ItineraryAccess,
  fallback: string,
): string {
  if (access.spot_name?.corner) return describeCorner(access.spot_name.corner);
  const landmark = access.spot_name?.landmark ?? access.landmark?.name;
  return landmark ? `a spot near ${landmark}` : fallback;
}

/** Name the landmark near a corner, which the spot's own name leaves out. */
export function cornerLandmark({ spot_name: name }: ItineraryAccess) {
  return name?.corner ? name.landmark : null;
}

/** List the places to look for during a ride, in travel order. */
export function rideLandmarks(ride: ItineraryRide) {
  return [
    ...(ride.passing_landmarks ?? []).map((landmark) => ({
      ...landmark,
      isGetReady: false,
    })),
    ...(ride.get_ready_landmark
      ? [{ ...ride.get_ready_landmark, isGetReady: true }]
      : []),
  ];
}

/** Say which place comes shortly before the drop-off. */
export function getReadyPhrase({
  name,
  meters_before_stop: meters,
}: ItineraryRideLandmark): string {
  const distance =
    Math.round(meters / READY_DISTANCE_STEP_METERS) *
    READY_DISTANCE_STEP_METERS;
  return `When you pass ${name}, about ${distance} m before your stop`;
}

/** Say when a spot has no name. */
export function spotContext(access: ItineraryAccess): string {
  return access.spot_name === null && !access.landmark
    ? "Approximate spot"
    : "";
}
