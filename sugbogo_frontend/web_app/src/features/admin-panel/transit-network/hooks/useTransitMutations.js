import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  createRouteVariant,
  createJeepneyRoute,
  createTransitPoint,
  deleteJeepneyRoute,
  deleteRouteVariant,
  deleteTransitPoint,
  updateJeepneyRoute,
  updateRouteVariant,
  updateTransitPoint,
} from "../services/transitNetworkService";
import { transitQueryKeys } from "./transitQueryKeys";
import { useTransitPublication } from "./transitPublicationContext";

export default function useTransitMutations() {
  const queryClient = useQueryClient();
  const publication = useTransitPublication();

  function write(collection, method, id, data, review, legacyWrite) {
    if (!publication) {
      throw new Error("Transit publication status is unavailable.");
    }
    return publication.submit({ collection, method, id, data }, legacyWrite, review);
  }

  async function invalidateRouteQueries(routeId) {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: transitQueryKeys.routes() }),
      queryClient.invalidateQueries({ queryKey: transitQueryKeys.variants() }),
      routeId
        ? queryClient.invalidateQueries({
            queryKey: transitQueryKeys.routeDetail(routeId),
          })
        : Promise.resolve(),
    ]);
  }

  async function invalidateTransitPointQueries(transitPointId) {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: transitQueryKeys.transitPoints(),
      }),
      queryClient.invalidateQueries({ queryKey: transitQueryKeys.variants() }),
      transitPointId
        ? queryClient.invalidateQueries({
            queryKey: transitQueryKeys.transitPointDetail(transitPointId),
          })
        : Promise.resolve(),
    ]);
  }

  async function invalidateVariantQueries(routeId, variantId) {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: transitQueryKeys.routes() }),
      queryClient.invalidateQueries({ queryKey: transitQueryKeys.variants() }),
      routeId
        ? queryClient.invalidateQueries({
            queryKey: transitQueryKeys.routeDetail(routeId),
          })
        : Promise.resolve(),
      variantId
        ? queryClient.invalidateQueries({
            queryKey: transitQueryKeys.variantDetail(variantId),
          })
        : Promise.resolve(),
    ]);
  }

  function refreshAfterRouteDeletion(deletedKey) {
    queryClient.removeQueries({ queryKey: deletedKey, exact: true });
    const keep = ({ queryKey }) =>
      !deletedKey.every((part, index) => queryKey[index] === part);
    void Promise.all([
      queryClient.invalidateQueries({
        queryKey: transitQueryKeys.routes(),
        predicate: keep,
      }),
      queryClient.invalidateQueries({
        queryKey: transitQueryKeys.variants(),
        predicate: keep,
      }),
      queryClient.invalidateQueries({
        queryKey: transitQueryKeys.transitPointDetails(),
      }),
    ]);
  }

  const deleteRouteMutation = useMutation({
    mutationFn: ({ id, review }) =>
      write("routes", "delete", id, undefined, review, () => deleteJeepneyRoute(id)),
    onSuccess: ({ staged }, { id }) => {
      if (!staged) refreshAfterRouteDeletion(transitQueryKeys.routeDetail(id));
    },
  });
  const deleteVariantMutation = useMutation({
    mutationFn: ({ id, review }) =>
      write("route-variants", "delete", id, undefined, review, () => deleteRouteVariant(id)),
    onSuccess: ({ staged }, { id }) => {
      if (!staged) refreshAfterRouteDeletion(transitQueryKeys.variantDetail(id));
    },
  });
  const createRouteMutation = useMutation({
    mutationFn: ({ data, review }) =>
      write("routes", "post", undefined, data, review, () => createJeepneyRoute(data)),
    onSuccess: ({ staged }) => !staged && invalidateRouteQueries(),
  });
  const updateRouteMutation = useMutation({
    mutationFn: ({ routeId, data, review }) =>
      write("routes", "patch", routeId, data, review, () => updateJeepneyRoute(routeId, data)),
    onSuccess: ({ staged }, { routeId }) => !staged && invalidateRouteQueries(routeId),
  });
  const createVariantMutation = useMutation({
    mutationFn: ({ data, review }) =>
      write("route-variants", "post", undefined, data, review, () => createRouteVariant(data)),
    onSuccess: ({ staged, record }) => !staged && invalidateVariantQueries(record.route_id, record.id),
  });
  const updateVariantMutation = useMutation({
    mutationFn: ({ variantId, data, review }) =>
      write("route-variants", "patch", variantId, data, review, () => updateRouteVariant(variantId, data)),
    onSuccess: ({ staged, record }) => !staged && invalidateVariantQueries(record.route_id, record.id),
  });
  const createPointMutation = useMutation({
    mutationFn: ({ data, review }) =>
      write("transit-points", "post", undefined, data, review, () => createTransitPoint(data)),
    onSuccess: ({ staged }) => !staged && invalidateTransitPointQueries(),
  });
  const updatePointMutation = useMutation({
    mutationFn: ({ transitPointId, data, review }) =>
      write("transit-points", "patch", transitPointId, data, review, () => updateTransitPoint(transitPointId, data)),
    onSuccess: ({ staged }, { transitPointId }) => !staged && invalidateTransitPointQueries(transitPointId),
  });
  const deletePointMutation = useMutation({
    mutationFn: ({ id, review }) =>
      write("transit-points", "delete", id, undefined, review, () => deleteTransitPoint(id)),
    onSuccess: async ({ staged }, { id: transitPointId }) => {
      if (staged) return;
      await queryClient.cancelQueries({
        queryKey: transitQueryKeys.transitPoints(),
      });
      const keepPoint = (point) => String(point.id) !== String(transitPointId);
      queryClient.setQueriesData(
        { queryKey: [...transitQueryKeys.transitPoints(), "list"] },
        (previous) => {
          if (!previous) return previous;
          const items = previous.items.filter(keepPoint);
          const removed = previous.items.length - items.length;
          if (!removed) return previous;
          const total = Math.max(0, previous.pagination.total_items - removed);
          const pages = Math.ceil(total / previous.pagination.page_size);
          return {
            ...previous,
            items,
            pagination: {
              ...previous.pagination,
              total_items: total,
              total_pages: pages,
              has_next: previous.pagination.page < pages,
            },
          };
        },
      );
      queryClient.setQueryData(
        transitQueryKeys.transitPointReferences(),
        (previous) => previous?.filter(keepPoint),
      );
      queryClient.removeQueries({
        queryKey: transitQueryKeys.transitPointDetail(transitPointId),
        exact: true,
      });
      // The workspace clears its selected ID before refetching active families.
      await Promise.all([
        transitQueryKeys.transitPoints(),
        transitQueryKeys.routes(),
        transitQueryKeys.variants(),
      ].map((queryKey) => queryClient.invalidateQueries({
        queryKey,
        refetchType: "none",
      })));
    },
  });
  const savedRecord = ({ record }) => record;
  return {
    createRoute: (data, review) => createRouteMutation.mutateAsync({ data, review }).then(savedRecord),
    updateRoute: (variables) => updateRouteMutation.mutateAsync(variables).then(savedRecord),
    createVariant: (data, review) => createVariantMutation.mutateAsync({ data, review }).then(savedRecord),
    updateVariant: (variables) => updateVariantMutation.mutateAsync(variables).then(savedRecord),
    createPoint: (data, review) => createPointMutation.mutateAsync({ data, review }),
    updatePoint: updatePointMutation.mutateAsync,
    deleteRoute: (id, review) => deleteRouteMutation.mutateAsync({ id, review }),
    deleteVariant: (id, review) => deleteVariantMutation.mutateAsync({ id, review }),
    deletePoint: (id, review) => deletePointMutation.mutateAsync({ id, review }),
    isCreatingRoute: createRouteMutation.isPending,
    isUpdatingRoute: updateRouteMutation.isPending,
    isCreatingVariant: createVariantMutation.isPending,
    isUpdatingVariant: updateVariantMutation.isPending,
    isCreatingPoint: createPointMutation.isPending,
    isUpdatingPoint: updatePointMutation.isPending,
    isDeletingPoint: deletePointMutation.isPending,
  };
}
