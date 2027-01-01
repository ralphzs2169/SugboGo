import type {
  ItineraryAccess,
  ItineraryRide,
} from "../types/experimentalItinerary.types";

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

/** Name where the jeepney is going, which tells its two directions apart. */
export function rideHeading(ride: ItineraryRide): string | null {
  if (ride.heading_landmark) return ride.heading_landmark;
  const toward = ride.direction.toward.trim();
  return ride.route_alignment_status === "reviewed" &&
    !/source path endpoint|endpoint-/i.test(toward)
    ? toward || null
    : null;
}

/** Say when a spot has no name. */
export function spotContext(access: ItineraryAccess): string {
  return access.spot_name === null && !access.landmark
    ? "Approximate spot"
    : "";
}
