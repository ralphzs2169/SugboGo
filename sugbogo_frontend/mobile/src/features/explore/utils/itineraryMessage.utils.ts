import { API_ERROR_CODE } from "@/shared/constants/errorCodes";
import { getRetryAfterMessage } from "@/shared/utils/retryAfterMessage";
import type { ItinerarySearchResult } from "../types/experimentalItinerary.types";

const UNAVAILABLE_CODES = [
  "ITINERARY_GRAPH_UNAVAILABLE",
  "ITINERARY_EVIDENCE_UNAVAILABLE",
];

/** Say why a journey request failed, so that the passenger knows whether to wait or reconnect. */
export function journeyErrorDescription(error: unknown): string {
  const { code, errors } = (error ?? {}) as {
    code?: string;
    errors?: { retry_after?: number };
  };
  if (code === "RATE_LIMIT_EXCEEDED")
    return `You've made several requests in a short time. ${getRetryAfterMessage(errors?.retry_after)}`;
  if (code === API_ERROR_CODE.NETWORK_ERROR)
    return "Check your internet connection and try again.";
  if (code === API_ERROR_CODE.REQUEST_TIMEOUT)
    return "This is taking longer than usual. Please try again.";
  if (code && UNAVAILABLE_CODES.includes(code))
    return "Jeepney routes are temporarily unavailable. Please try again later.";
  return "Something went wrong on our side. Please try again.";
}

/** Explain an empty search with the server's reason, unless some routes were not checked. */
export function emptySearchContent(result: ItinerarySearchResult) {
  const { coverage, reason } = result;
  if (
    coverage.alternatives_unchecked ||
    coverage.incomplete_reason ||
    (result.max_transfers > 0 &&
      (coverage.variants_outside_graph?.length ?? 0) > 0)
  )
    return {
      title: "No journey suggestion yet",
      description:
        "We couldn't suggest a journey from the routes checked so far. Other routes may still be available or not yet added to SugboGo. Try another starting point or check again.",
    };
  if (reason === "no_route_near_origin")
    return {
      title: "No jeepney route near your starting point",
      description:
        "No route in SugboGo passes close to it. Some routes may not be added yet. Try a starting point near a main road.",
    };
  if (reason === "no_route_near_destination")
    return {
      title: "No jeepney route near this place",
      description:
        "No route in SugboGo passes close to your destination. Some routes may not be added yet.",
    };
  if (reason === "no_forward_journey")
    return {
      title: "No jeepney trip between these places",
      description:
        "Routes pass near both places, but we found no trip that connects them in the right direction. Try another starting point.",
    };
  return {
    title: "No journey suggestion yet",
    description:
      "We couldn't suggest a journey using the routes currently available in SugboGo. Some jeepney routes may not be added yet. Try another starting point or check again.",
  };
}
