import type {
  ItineraryAccess,
  ItineraryDetail,
  ItineraryWalk,
} from "@/features/explore/types/experimentalItinerary.types";

const start = { latitude: 10.31, longitude: 123.89 };
const middle = { latitude: 10.31, longitude: 123.9 };
const end = { latitude: 10.3, longitude: 123.9 };

const walk = (from: typeof start, to: typeof start): ItineraryWalk => ({
  from,
  to,
  path_token: "expiring-token",
  path: null,
  estimated_minutes: 2,
  status: "available",
  diagnostic_code: "provider-note",
  straight_line_distance_meters: 100,
  walking_distance_meters: 130,
  mapped_distance_meters: 140,
  duration_seconds: 110,
  encoded_polyline: "google-line",
  provider_start: from,
  provider_end: to,
  source: "google_routes",
  warnings: [],
});

const spot = (point: typeof start, corner: string): ItineraryAccess => ({
  route_position: { ...point, fraction: 0.5 },
  access_coordinate: point,
  coordinate_status: "provisional",
  permission: "unknown",
  passenger_location_verified: false,
  landmark: {
    place_id: "google-place",
    name: "Google Mall",
    address: "Google address",
    location: point,
    distance_meters: 10,
    source: "google_places",
    attributions: [],
  },
  spot_name: { corner, landmark: null },
});

/** A trip with one transfer, as the server sends it. */
export const tripDetail: ItineraryDetail = {
  business_id: 21,
  origin: start,
  destination: end,
  max_transfers: 2,
  rank: 1,
  transfer_count: 1,
  route_alignment_status: "unreviewed",
  passenger_access_verified: false,
  passenger_ready: false,
  has_blocking_evidence: false,
  access_walk: walk(start, start),
  egress_walk: walk(end, end),
  ride_legs: [
    {
      variant_id: 8,
      geometry_revision: "revision",
      route_code: "04D",
      alternative_route_codes: ["04I"],
      other_street_route_codes: ["04I"],
      route_alignment_status: "unreviewed",
      route_provenance: null,
      direction: { from: "A", toward: "B" },
      heading_landmark: "JY Square",
      boarding: spot(start, "Start St. corner First St."),
      alighting: spot(middle, "Middle St. corner First St."),
      ride_distance_meters: 2000,
      geometry: [start, middle],
      passing_landmarks: [
        { name: "City Market", location: middle, meters_before_stop: 900 },
      ],
      get_ready_landmark: {
        name: "Town Church",
        location: middle,
        meters_before_stop: 300,
      },
    },
    {
      variant_id: 9,
      geometry_revision: "revision",
      route_code: "14D",
      route_alignment_status: "unreviewed",
      route_provenance: null,
      direction: { from: "B", toward: "C" },
      boarding: spot(middle, "Middle St. corner Second St."),
      alighting: spot(end, "End St. corner Second St."),
      ride_distance_meters: 1000,
      geometry: [middle, end],
    },
  ],
  transfers: [
    {
      from_variant_id: 8,
      to_variant_id: 9,
      validation_status: "provisional",
      passenger_access_verified: false,
      passenger_ready: false,
      centerline_gap_meters: 5,
      alighting_route_fraction: 0.9,
      boarding_route_fraction: 0.1,
      walk: walk(middle, middle),
    },
  ],
  arrival_landmark: {
    id: 4,
    name: "Town Plaza",
    ...end,
    access_directions: "Enter beside the bakery.",
  },
  totals: {
    mapped_walking_distance_meters: 400,
    straight_line_walking_distance_meters: 300,
    walking_distance_meters: 390,
    ride_distance_meters: 3000,
    transfer_penalty_meters: 500,
    ranking_cost_meters: 3900,
    estimated_minutes: 28,
  },
};
