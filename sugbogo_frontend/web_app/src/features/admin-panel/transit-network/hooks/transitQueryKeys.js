export const transitQueryKeys = {
  all: ["admin", "transit"],
  publication: () => [...transitQueryKeys.all, "publication"],
  publicationJob: (id) => [...transitQueryKeys.all, "publication-jobs", String(id)],
  routes: () => [...transitQueryKeys.all, "routes"],
  routeReferences: () => [...transitQueryKeys.routes(), "references"],
  routeList: (params) => [...transitQueryKeys.routes(), "list", params],
  routeDetails: () => [...transitQueryKeys.routes(), "detail"],
  routeDetail: (routeId) => [
    ...transitQueryKeys.routeDetails(),
    String(routeId),
  ],
  variants: () => [...transitQueryKeys.all, "route-variants"],
  variantList: (params) => [...transitQueryKeys.variants(), "list", params],
  variantReferences: () => [...transitQueryKeys.variants(), "references"],
  variantDetails: () => [...transitQueryKeys.variants(), "detail"],
  variantDetail: (variantId) => [
    ...transitQueryKeys.variantDetails(),
    String(variantId),
  ],
  transitPoints: () => [...transitQueryKeys.all, "transit-points"],
  transitPointList: (params) => [
    ...transitQueryKeys.transitPoints(),
    "list",
    params,
  ],
  transitPointReferences: () => [...transitQueryKeys.transitPoints(), "references"],
  transitPointDetails: () => [
    ...transitQueryKeys.transitPoints(),
    "detail",
  ],
  transitPointDetail: (transitPointId) => [
    ...transitQueryKeys.transitPointDetails(),
    String(transitPointId),
  ],
};
