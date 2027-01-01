import { z } from "zod";

import type {
  ItineraryAccess,
  ItineraryDetail,
  ItineraryRideLandmark,
  ItineraryWalk,
} from "@/features/explore/types/experimentalItinerary.types";

const text = z.string().trim().min(1).max(500);
const meters = z.number().finite().nonnegative();
const coordinate = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
});
const alignment = z.enum(["unreviewed", "reviewed", "disputed"]);
const walkStatus = z.enum([
  "available",
  "no_route",
  "timeout",
  "quota_or_billing",
  "provider_error",
  "invalid_coordinates",
  "unsuitable_endpoints",
  "prohibited_access",
  "distance_limit",
  "budget_exhausted",
  "not_evaluated",
]);
const warnings = z.array(z.string().max(1000)).max(20);

const walk = z.object({
  from: coordinate.nullable(),
  to: coordinate.nullable(),
  path: z
    .object({
      status: walkStatus,
      distance_meters: meters.nullable(),
      duration_seconds: meters.nullable(),
      encoded_polyline: z.string().max(100_000).nullable(),
      warnings,
      uses_footpaths: z.boolean().optional(),
    })
    .nullable()
    .optional(),
  estimated_minutes: meters.optional(),
  status: walkStatus,
  diagnostic_code: z.null(),
  straight_line_distance_meters: meters,
  walking_distance_meters: meters.optional(),
  mapped_distance_meters: z.null(),
  duration_seconds: z.null(),
  encoded_polyline: z.null(),
  provider_start: z.null(),
  provider_end: z.null(),
  source: z.null(),
  warnings,
});

const access = z.object({
  route_position: coordinate.extend({ fraction: z.number().finite() }),
  access_coordinate: coordinate.nullable(),
  coordinate_status: z.enum(["provisional", "verified", "invalid"]),
  permission: z.enum(["unknown", "permitted", "prohibited"]),
  passenger_location_verified: z.boolean(),
  landmark: z.null(),
  spot_name: z
    .object({
      corner: text.nullable(),
      landmark: text.nullable(),
      landmark_location: coordinate.nullable().optional(),
    })
    .nullable()
    .optional(),
});

const rideLandmark = z.object({
  name: text,
  location: coordinate,
  meters_before_stop: meters,
});

const ride = z.object({
  variant_id: z.number().int().positive(),
  geometry_revision: z.string().max(500),
  route_code: text,
  alternative_route_codes: z.array(text).max(50).optional(),
  other_street_route_codes: z.array(text).max(50).optional(),
  route_alignment_status: alignment,
  route_provenance: z.string().max(1000).nullable(),
  direction: z.object({
    from: z.string().max(500),
    toward: z.string().max(500),
  }),
  heading_landmark: text.nullable().optional(),
  boarding: access,
  alighting: access,
  ride_distance_meters: meters,
  // The saved steps have no map, so the line of the route is left out.
  geometry: z.array(coordinate).max(0),
  passing_landmarks: z.array(rideLandmark).max(20).optional(),
  get_ready_landmark: rideLandmark.nullable().optional(),
});

/** Keep the parts of a trip that its steps show, for up to two transfers. */
export const savedTripSchema = z
  .object({
    business_id: z.number().int().positive(),
    origin: coordinate,
    destination: coordinate,
    max_transfers: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    rank: z.number().int().nonnegative(),
    transfer_count: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    route_alignment_status: alignment,
    passenger_access_verified: z.boolean(),
    passenger_ready: z.boolean(),
    has_blocking_evidence: z.boolean(),
    access_walk: walk,
    egress_walk: walk,
    ride_legs: z.array(ride).min(1).max(3),
    transfers: z
      .array(
        z.object({
          from_variant_id: z.number().int().positive(),
          to_variant_id: z.number().int().positive(),
          validation_status: z.enum([
            "provisional",
            "pedestrian_validated",
            "non_walkable",
          ]),
          passenger_access_verified: z.boolean(),
          passenger_ready: z.boolean(),
          centerline_gap_meters: meters,
          alighting_route_fraction: z.number().finite(),
          boarding_route_fraction: z.number().finite(),
          walk,
        }),
      )
      .max(2),
    arrival_landmark: coordinate
      .extend({
        id: z.number().int().positive(),
        name: text,
        access_directions: z.string().trim().min(1).max(1000),
      })
      .nullable()
      .optional(),
    totals: z.object({
      mapped_walking_distance_meters: z.null(),
      straight_line_walking_distance_meters: meters,
      walking_distance_meters: meters.optional(),
      ride_distance_meters: meters,
      transfer_penalty_meters: z.number().finite(),
      ranking_cost_meters: z.number().finite(),
      estimated_minutes: meters.optional(),
    }),
  })
  .refine(
    (trip) =>
      trip.transfers.length === trip.ride_legs.length - 1 &&
      trip.transfer_count === trip.transfers.length,
    "Every pair of rides needs one transfer.",
  );

export type SavedTrip = z.infer<typeof savedTripSchema>;

/** Leave out the expiring request token and everything that came from Google. */
function savedWalk(walk: ItineraryWalk): SavedTrip["access_walk"] {
  return {
    from: walk.from,
    to: walk.to,
    path: walk.path,
    estimated_minutes: walk.estimated_minutes,
    status: walk.status,
    diagnostic_code: null,
    straight_line_distance_meters: walk.straight_line_distance_meters,
    walking_distance_meters: walk.walking_distance_meters,
    mapped_distance_meters: null,
    duration_seconds: null,
    encoded_polyline: null,
    provider_start: null,
    provider_end: null,
    source: null,
    warnings: walk.warnings,
  };
}

/** Google's place details may not be stored, so a spot keeps only its own name. */
function savedAccess(
  access: ItineraryAccess,
): SavedTrip["ride_legs"][number]["boarding"] {
  return { ...access, landmark: null };
}

/** Servers can place a landmark slightly past the stop, which the steps do not show. */
function savedLandmark(landmark: ItineraryRideLandmark) {
  return {
    ...landmark,
    meters_before_stop: Math.max(0, landmark.meters_before_stop),
  };
}

/** Copy the parts of an open trip that its steps need without a connection. */
export function toSavedTrip(detail: ItineraryDetail): SavedTrip {
  return {
    ...detail,
    access_walk: savedWalk(detail.access_walk),
    egress_walk: savedWalk(detail.egress_walk),
    ride_legs: detail.ride_legs.map((ride) => ({
      ...ride,
      boarding: savedAccess(ride.boarding),
      alighting: savedAccess(ride.alighting),
      geometry: [],
      passing_landmarks: ride.passing_landmarks?.map(savedLandmark),
      get_ready_landmark:
        ride.get_ready_landmark && savedLandmark(ride.get_ready_landmark),
    })),
    transfers: detail.transfers.map((transfer) => ({
      ...transfer,
      walk: savedWalk(transfer.walk),
    })),
    arrival_landmark: detail.arrival_landmark?.access_directions.trim()
      ? detail.arrival_landmark
      : null,
    totals: { ...detail.totals, mapped_walking_distance_meters: null },
  };
}

/** Identify a trip by its rides and stops, so that saving it again replaces the first copy. */
export function savedTripKey(trip: SavedTrip): string {
  const spot = ({ access_coordinate, route_position }: SavedAccess) => {
    const { latitude, longitude } = access_coordinate ?? route_position;
    return `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
  };
  return trip.ride_legs
    .map((ride) =>
      [ride.variant_id, spot(ride.boarding), spot(ride.alighting)].join("-"),
    )
    .join("_");
}

type SavedAccess = SavedTrip["ride_legs"][number]["boarding"];
