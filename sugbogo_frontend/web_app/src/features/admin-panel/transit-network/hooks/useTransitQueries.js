import { keepPreviousData, useQuery } from "@tanstack/react-query";

import {
  fetchJeepneyRoute,
  fetchJeepneyRoutes,
  fetchJeepneyRouteReferences,
  fetchRouteVariants,
  fetchRouteVariant,
  fetchTransitPoint,
  fetchTransitPoints,
  fetchTransitPointReferences,
  fetchTransitPublication,
  fetchTransitPublicationJob,
  fetchRouteVariantReferences,
} from "../services/transitNetworkService";
import { transitQueryKeys } from "./transitQueryKeys";

export const isOutstandingPublication = (job) =>
  ["pending", "processing", "ready"].includes(job?.state);

export const isTerminalPublication = (job) =>
  ["published", "failed", "superseded"].includes(job?.state);

export const transitPublicationQuery = () => ({
  queryKey: transitQueryKeys.publication(),
  queryFn: ({ signal }) => fetchTransitPublication({ signal }),
  staleTime: 0,
  retry: false,
});

export function useTransitPublicationMode() {
  return useQuery({
    ...transitPublicationQuery(),
    refetchOnMount: "always",
    refetchInterval: ({ state }) => state.data?.enabled === true ? 5000 : false,
  });
}

export function useTransitPublicationJob(id, enabled) {
  return useQuery({
    queryKey: transitQueryKeys.publicationJob(id),
    queryFn: ({ signal }) => fetchTransitPublicationJob(id, { signal }),
    enabled: enabled && id != null,
    retry: false,
    refetchOnMount: "always",
    refetchInterval: ({ state }) => isTerminalPublication(state.data) ? false : 2000,
  });
}

/** Cache complete references separately and hide stale results after a failed refresh. */
function useTransitReferences({ queryKey, queryFn, enabled = true }) {
  const query = useQuery({ queryKey, queryFn, enabled });
  return {
    items: query.error ? [] : query.data ?? [],
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useTransitPointReferences(options = {}) {
  return useTransitReferences({
    queryKey: transitQueryKeys.transitPointReferences(),
    queryFn: ({ signal }) => fetchTransitPointReferences({ signal }),
    enabled: options.enabled,
  });
}

export function useJeepneyRouteReferences(enabled) {
  return useTransitReferences({
    queryKey: transitQueryKeys.routeReferences(),
    queryFn: ({ signal }) => fetchJeepneyRouteReferences({ signal }),
    enabled,
  });
}

export function useRouteVariantReferences(options = {}) {
  return useTransitReferences({
    queryKey: transitQueryKeys.variantReferences(),
    queryFn: ({ signal }) => fetchRouteVariantReferences({ signal }),
    enabled: options.enabled,
  });
}

function usePaginatedTransitQuery({ queryKey, queryFn, enabled = true }) {
  const query = useQuery({
    queryKey,
    queryFn,
    enabled,
    placeholderData: keepPreviousData,
  });
  const response = query.data;

  return {
    items: response?.items ?? [],
    dataUpdatedAt: query.dataUpdatedAt,
    isPlaceholderData: query.isPlaceholderData,
    totalItems: response?.pagination?.total_items ?? 0,
    pageCount: response?.pagination?.total_pages ?? 0,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useJeepneyRoutes(params = {}, options = {}) {
  return usePaginatedTransitQuery({
    queryKey: transitQueryKeys.routeList(params),
    queryFn: () => fetchJeepneyRoutes(params),
    enabled: options.enabled,
  });
}

export function useJeepneyRoute(routeId, options = {}) {
  const query = useQuery({
    ...options,
    queryKey: transitQueryKeys.routeDetail(routeId),
    queryFn: ({ signal }) => fetchJeepneyRoute(routeId, { signal }),
    enabled: options.enabled !== false && Boolean(routeId),
  });

  return {
    route: query.data ?? null,
    isFetchedAfterMount: query.isFetchedAfterMount,
    isFetching: query.isFetching,
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useRouteVariants(params = {}, options = {}) {
  return usePaginatedTransitQuery({
    queryKey: transitQueryKeys.variantList(params),
    queryFn: () => fetchRouteVariants(params),
    enabled: options.enabled,
  });
}

export function useRouteVariant(variantId, options = {}) {
  const query = useQuery({
    ...options,
    queryKey: transitQueryKeys.variantDetail(variantId),
    queryFn: ({ signal }) => fetchRouteVariant(variantId, { signal }),
    enabled: options.enabled !== false && Boolean(variantId),
  });

  return {
    variant: query.data ?? null,
    isFetchedAfterMount: query.isFetchedAfterMount,
    isFetching: query.isFetching,
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useTransitPoints(params = {}, options = {}) {
  return usePaginatedTransitQuery({
    queryKey: transitQueryKeys.transitPointList(params),
    queryFn: ({ signal }) => fetchTransitPoints(params, { signal }),
    enabled: options.enabled,
  });
}

export function useTransitPoint(transitPointId, options = {}) {
  const query = useQuery({
    ...options,
    queryKey: transitQueryKeys.transitPointDetail(transitPointId),
    queryFn: ({ signal }) => fetchTransitPoint(transitPointId, { signal }),
    enabled: options.enabled !== false && Boolean(transitPointId),
  });

  return {
    transitPoint: query.data ?? null,
    isFetchedAfterMount: query.isFetchedAfterMount,
    dataUpdatedAt: query.dataUpdatedAt,
    isFetching: query.isFetching,
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
  };
}
