import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";

import { throwOnApiError } from "@/shared/utils/throwOnApiError";

import { getItineraryWalkingPath } from "../api/experimentalItinerary.service";
import type {
  ItineraryDetail,
  WalkStatus,
} from "../types/experimentalItinerary.types";
import {
  isGuidedWalk,
  journeyWalks,
  readWalkingPath,
} from "../utils/walkingPath.utils";

/** The same request can succeed later, so these must not be kept as the walk's answer. */
const TEMPORARY_FAILURES: WalkStatus[] = [
  "timeout",
  "quota_or_billing",
  "provider_error",
];

/**
 * Load the path of the selected walk and keep the paths loaded before it.
 *
 * Each request is billed, so a path is requested only after the passenger
 * selects its walk. A temporary failure is requested again only when the
 * passenger selects the walk again.
 */
export default function useWalkingPaths(
  detail: ItineraryDetail,
  selectedIndex: number | null,
) {
  const walks = useMemo(() => journeyWalks(detail), [detail]);
  const queries = useQueries({
    queries: walks.map((walk, index) => ({
      queryKey: ["itinerary-walking-path", detail.business_id, walk.path_token],
      queryFn: async () => {
        const response = await getItineraryWalkingPath(
          detail.business_id,
          walk.path_token ?? "",
        ).then(throwOnApiError);
        if (TEMPORARY_FAILURES.includes(response.status))
          throw new Error(`Walking path unavailable: ${response.status}`);
        return readWalkingPath(walk, response);
      },
      enabled:
        index === selectedIndex &&
        Boolean(walk.path_token) &&
        isGuidedWalk(walk),
      retry: false,
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    })),
  });
  return walks.map((walk, index) => ({
    walk,
    path: queries[index].data ?? null,
    isLoading: queries[index].isLoading,
    /** The path was requested, but only the straight line is available. */
    isUnavailable:
      queries[index].isError ||
      (queries[index].isSuccess && !queries[index].data),
  }));
}
