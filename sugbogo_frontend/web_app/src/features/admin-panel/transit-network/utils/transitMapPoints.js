/** Collect the start and end points of the given directions, without repeats. */
export function getDirectionEndpoints(variants) {
  const endpoints = new Map();

  for (const { origin, destination } of variants) {
    for (const point of [origin, destination]) {
      if (point) {
        endpoints.set(String(point.id), point);
      }
    }
  }

  return [...endpoints.values()];
}

/** Return the part a point plays in the edited or selected direction. */
export function getRoutePointRole(pointId, direction) {
  const id = String(pointId);

  if (id === String(direction?.originId)) {
    return "origin";
  }
  if (id === String(direction?.destinationId)) {
    return "destination";
  }
  return direction?.intermediatePointIds?.includes(id)
    ? "transit-point"
    : "available";
}
