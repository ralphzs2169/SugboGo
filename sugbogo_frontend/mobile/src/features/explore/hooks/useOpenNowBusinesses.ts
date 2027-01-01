import {
  focusManager,
  hashKey,
  onlineManager,
  useQuery,
  useQueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import type { LocationObject } from "expo-location";
import { useIsFocused } from "expo-router";
import { useCallback, useEffect, useState } from "react";

import { calculateDistanceInKm } from "@/shared/utils/distance.utils";
import { throwOnApiError } from "@/shared/utils/throwOnApiError";

import { getOpenNowBusinesses } from "../api/exploreBusiness.service";
import { OPEN_NOW_BUSINESSES_QUERY_KEY } from "../constants/exploreHomepageQueries";
import type {
  ExploreBusiness,
  OpenNowPreview,
} from "../types/exploreBusiness.types";

// New GPS readings differ slightly even when the explorer has not really moved.
const SAME_AREA_RADIUS_KM = 1;

const EMPTY_PREVIEW: OpenNowPreview = { mode: "open_nearby", items: [] };

/** Accepts the plain open-now list returned by servers without fallbacks. */
function toPreview(data: OpenNowPreview | ExploreBusiness[]): OpenNowPreview {
  return Array.isArray(data) ? { mode: "open_nearby", items: data } : data;
}

/** Keeps the current cards while refreshing nearby, but never after a real move. */
function previewFromSameArea(
  previous: OpenNowPreview | undefined,
  previousKey: QueryKey | undefined,
  latitude: number | null,
  longitude: number | null,
) {
  const [previousLatitude, previousLongitude] = previousKey?.slice(-2) ?? [];

  if (
    latitude === null ||
    longitude === null ||
    typeof previousLatitude !== "number" ||
    typeof previousLongitude !== "number"
  ) {
    return undefined;
  }

  const movedKm = calculateDistanceInKm(
    previousLatitude,
    previousLongitude,
    latitude,
    longitude,
  );
  return movedKm <= SAME_AREA_RADIUS_KM ? previous : undefined;
}

/** Builds location-specific queries without persisting time-sensitive availability. */
function openNowQueryOptions(location: LocationObject | null) {
  const latitude = location?.coords.latitude ?? null;
  const longitude = location?.coords.longitude ?? null;

  return {
    queryKey: [...OPEN_NOW_BUSINESSES_QUERY_KEY, latitude, longitude],
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      if (latitude === null || longitude === null) {
        return EMPTY_PREVIEW;
      }

      return toPreview(
        throwOnApiError(
          await getOpenNowBusinesses(latitude, longitude, signal),
        ),
      );
    },
    staleTime: 30_000,
    retry: false,
  };
}

/**
 * Loads nearby open businesses in backend order for the selected location.
 *
 * When nothing nearby is open, the server fills the preview with open places
 * farther away or places opening next, identified by the returned mode.
 *
 * Refreshes on screen return and every minute while focused, and supports
 * explicit refreshes using newly resolved coordinates rather than stale state.
 */
export default function useOpenNowBusinesses(
  location: LocationObject | null,
  enabled = true,
) {
  const queryClient = useQueryClient();
  const isFocused = useIsFocused();
  const [failedRefresh, setFailedRefresh] = useState<string | null>(null);
  const query = useQuery({
    ...openNowQueryOptions(location),
    placeholderData: (previous, previousQuery) =>
      previewFromSameArea(
        previous,
        previousQuery?.queryKey,
        location?.coords.latitude ?? null,
        location?.coords.longitude ?? null,
      ),
    enabled: (current) =>
      enabled &&
      isFocused &&
      location !== null &&
      !(failedRefresh === current.queryHash && current.state.error !== null),
    refetchInterval: enabled && isFocused ? 60_000 : false,
    refetchOnWindowFocus: "always",
  });

  useEffect(() => {
    if (isFocused) {
      setFailedRefresh(null);
      void queryClient.invalidateQueries({
        queryKey: OPEN_NOW_BUSINESSES_QUERY_KEY,
      });
    }
  }, [isFocused, queryClient]);

  useEffect(() => {
    if (!failedRefresh || !enabled || !isFocused) return;
    // Retain Retry and the normal minute cadence, without retrying on re-enable.
    const timeout = setTimeout(() => setFailedRefresh(null), 60_000);
    const unsubscribe = focusManager.subscribe((focused) => {
      if (focused) setFailedRefresh(null);
    });
    return () => {
      clearTimeout(timeout);
      unsubscribe();
    };
  }, [enabled, failedRefresh, isFocused]);

  const refreshAtLocation = useCallback(
    async (nextLocation: LocationObject) => {
      // Let the observer expose a paused state instead of awaiting connectivity.
      if (!onlineManager.isOnline()) {
        return;
      }

      const options = openNowQueryOptions(nextLocation);
      try {
        await queryClient.fetchQuery({
          ...options,
          staleTime: 0,
        });
      } catch (error) {
        setFailedRefresh(hashKey(options.queryKey));
        throw error;
      }
    },
    [queryClient],
  );

  return {
    businesses: query.data?.items ?? EMPTY_PREVIEW.items,
    mode: query.data?.mode ?? EMPTY_PREVIEW.mode,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isPaused: query.isPaused,
    error: query.error,
    refetch: query.refetch,
    refreshAtLocation,
  };
}
