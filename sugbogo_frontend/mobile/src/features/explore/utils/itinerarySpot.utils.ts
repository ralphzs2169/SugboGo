import type { ItineraryAccess } from "../types/experimentalItinerary.types";

/** Name a suggested spot by its street corner, or by a landmark when no corner is close. */
export function spotPhrase(access: ItineraryAccess, fallback: string): string {
  if (access.spot_name?.corner) return `at ${access.spot_name.corner}`;
  const landmark = access.spot_name?.landmark ?? access.landmark?.name;
  return landmark ? `near ${landmark}` : fallback;
}

/** Name the place to walk to, without the "at" used when boarding or getting off. */
export function spotDestination(access: ItineraryAccess, fallback: string): string {
  if (access.spot_name?.corner) return access.spot_name.corner;
  const landmark = access.spot_name?.landmark ?? access.landmark?.name;
  return landmark ? `a spot near ${landmark}` : fallback;
}

/** Add what the spot's name leaves out: a landmark near the corner, or that it has no name. */
export function spotContext(access: ItineraryAccess): string {
  const { spot_name: name } = access;
  if (name?.corner && name.landmark) return `Near ${name.landmark}`;
  return name === null && !access.landmark ? "Approximate spot" : "";
}
