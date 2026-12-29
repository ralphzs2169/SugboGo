import type { DirectJourneyNoRouteReason } from "../types/directJourney.types";

export function formatJourneyDistance(distanceInMeters: number): string {
  if (distanceInMeters < 1000) {
    return `${Math.round(distanceInMeters)} m`;
  }

  const distanceInKilometers = distanceInMeters / 1000;

  if (distanceInKilometers < 10) {
    return `${distanceInKilometers.toFixed(1)} km`;
  }

  return `${Math.round(distanceInKilometers)} km`;
}

/** Describe an estimated time, such as "58 min" or "1 hr 10 min". */
export function formatTripTime(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} hr${rest ? ` ${rest} min` : ""}`;
}

/** Describe the number of rides without repeating the route codes. */
export function formatTransferCount(count: number): string {
  if (count === 0) return "Direct";
  return `${count} ${count === 1 ? "transfer" : "transfers"}`;
}

/** Join interchangeable route codes, such as "04C, 04I or 04L". */
export function formatRouteChoices(codes: string[]): string {
  if (codes.length < 2) return codes.join("");
  return `${codes.slice(0, -1).join(", ")} or ${codes[codes.length - 1]}`;
}

export function getNoDirectJourneyContent(
  reason: DirectJourneyNoRouteReason | null,
) {
  if (reason === "no_nearby_boarding_point") {
    return {
      title: "No boarding point nearby",
      description:
        "SugboGo couldn't find a managed boarding point close enough to your current location.",
    };
  }

  if (reason === "no_nearby_alighting_point") {
    return {
      title: "No direct route close to this destination",
      description:
        "SugboGo's current network doesn't have a convenient direct route that gets close enough to this place.",
    };
  }

  return {
    title: "No convenient direct route found",
    description:
      "There isn't a direct jeepney route in SugboGo's current network that is close enough to both you and this destination.",
  };
}
