import { useEffect, useMemo } from "react";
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
 * Load the path of every walk that is long enough to need one.
 *
 * Most paths arrive with the trip. Google is asked only for walks that
 * OpenStreetMap could not map.
 *
 * Each request is billed, so paths are shared by trips with the same walk. A
 * failed request is repeated only when the passenger selects its walk.
 */
export default function useWalkingPaths(
  detail: ItineraryDetail,
  selectedIndex: number | null,
) {
  const walks = useMemo(() => journeyWalks(detail), [detail]);
  const queries = useQueries({
    queries: walks.map((walk) => ({
      // The token changes each time a trip is opened, but the walk does not.
      queryKey: [
        "itinerary-walking-path",
        detail.business_id,
        walk.from,
        walk.to,
      ],
      queryFn: async () => {
        const response = await getItineraryWalkingPath(
          detail.business_id,
          walk.path_token ?? "",
        ).then(throwOnApiError);
        if (TEMPORARY_FAILURES.includes(response.status))
          throw new Error(`Walking path unavailable: ${response.status}`);
        return readWalkingPath(walk, response);
      },
      initialData: walk.path ? readWalkingPath(walk, walk.path) : undefined,
      enabled: Boolean(walk.path_token) && isGuidedWalk(walk),
      retry: false,
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    })),
  });
  const selected = selectedIndex === null ? undefined : queries[selectedIndex];
  useEffect(() => {
    if (selected?.isError) void selected.refetch();
    // Retry on selection only, never because the retry itself failed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndex]);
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
