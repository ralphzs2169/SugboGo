import { getDistance } from "geolib";

type Coordinates = { latitude: number; longitude: number };

/** Describes the straight-line distance between a landmark and the business. */
export function formatLandmarkDistance(
  business: Coordinates,
  landmark: Coordinates,
) {
  // Rounded to 10 m, since a pin is never more exact than that.
  const meters = Math.max(
    10,
    Math.round(getDistance(business, landmark) / 10) * 10,
  );
  return meters < 1000
    ? `${meters} m away`
    : `${(meters / 1000).toFixed(1)} km away`;
}
