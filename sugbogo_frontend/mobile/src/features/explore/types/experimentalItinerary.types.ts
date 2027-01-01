import type { ArrivalLandmark } from "./directJourney.types";

export type ItineraryCoordinate = { latitude: number; longitude: number };
export type TransferLimit = 0 | 1 | 2;
export type RouteAlignmentStatus = "unreviewed" | "reviewed" | "disputed";

export type WalkStatus =
  | "available"
  | "no_route"
  | "timeout"
  | "quota_or_billing"
  | "provider_error"
  | "invalid_coordinates"
  | "unsuitable_endpoints"
  | "prohibited_access"
  | "distance_limit"
  | "budget_exhausted"
  | "not_evaluated";

type ItineraryContext = {
  guidance_mode?: "geometry";
  business_id: number;
  origin: ItineraryCoordinate;
  destination: ItineraryCoordinate;
  max_transfers: TransferLimit;
};

export type ItineraryTotals = {
  mapped_walking_distance_meters: number | null;
  straight_line_walking_distance_meters: number;
  /** Distance along streets, or an estimate of it. Older servers do not send it. */
  walking_distance_meters?: number;
  ride_distance_meters: number;
  transfer_penalty_meters: number;
  ranking_cost_meters: number;
  /** Planning estimate for the whole trip. Older servers do not send it. */
  estimated_minutes?: number;
};

type ItineraryStatus = {
  rank: number;
  transfer_count: TransferLimit;
  route_alignment_status: RouteAlignmentStatus;
  passenger_access_verified: boolean;
  passenger_ready: boolean;
  has_blocking_evidence: boolean;
};

export type ItineraryOption = ItineraryStatus &
  ItineraryTotals & {
    selection: string;
    route_sequence: string[];
    /** Other routes serving the same stops, listed for each ride. */
    alternative_routes?: string[][];
    walking_statuses: WalkStatus[];
  };

export type ItineraryWalkingSuggestion = {
  straight_line_distance_meters: number;
  /** Distance along streets, or an estimate of it. Older servers do not send it. */
  walking_distance_meters?: number;
  estimated_minutes: number;
  recommended: boolean;
  /** The path that the time was measured on. Older servers do not send it. */
  path?: ItineraryWalkingPath | null;
};

export type ItinerarySearchResult = ItineraryContext & {
  options: ItineraryOption[];
  walking?: ItineraryWalkingSuggestion | null;
  reason:
    | "no_geometric_journey"
    | "no_route_near_origin"
    | "no_route_near_destination"
    | "no_forward_journey"
    | "candidate_excluded_by_validation"
    | "search_incomplete"
    | "walking_is_shorter"
    | null;
  validation_stage?: "spatial" | "minimum_ride_distance" | null;
  coverage: {
    incomplete_reason: "candidate_budget" | "connection_budget" | null;
    graph_revision?: string;
    graph_variant_count?: number;
    variants_outside_graph?: number[];
    variants_excluded_by_spatial_validation: number;
    geometric_candidates_considered: number;
    geometric_candidates_truncated: boolean;
    candidates_evaluated: number;
    alternatives_unchecked: boolean;
    walking_checks_deferred: boolean;
    walking_provider_unavailable?: boolean;
    nearby_origin_variants?: number;
    nearby_destination_variants?: number;
  };
};

export type ItineraryWalk = {
  from: ItineraryCoordinate | null;
  to: ItineraryCoordinate | null;
  /** Requests this walk's path. Missing from servers without walking paths. */
  path_token?: string | null;
  /** The path from OpenStreetMap, when it has one. Older servers do not send it. */
  path?: ItineraryWalkingPath | null;
  /** This walk's share of the trip's estimated time. Older servers do not send it. */
  estimated_minutes?: number;
  status: WalkStatus;
  diagnostic_code: string | null;
  straight_line_distance_meters: number;
  /** Distance along streets, or an estimate of it. Older servers do not send it. */
  walking_distance_meters?: number;
  mapped_distance_meters: number | null;
  duration_seconds: number | null;
  encoded_polyline: string | null;
  provider_start: ItineraryCoordinate | null;
  provider_distance_meters?: number | null;
  distance_limit_meters?: number | null;
  provider_end: ItineraryCoordinate | null;
  source: "google_routes" | null;
  warnings: string[];
};

export type ItineraryWalkingPath = {
  status: WalkStatus;
  distance_meters: number | null;
  duration_seconds: number | null;
  encoded_polyline: string | null;
  warnings: string[];
  /** Part of the path is away from streets, where Google Maps can miss it. */
  uses_footpaths?: boolean;
};

type ItineraryLandmark = {
  place_id: string;
  name: string;
  address: string;
  location: ItineraryCoordinate;
  distance_meters: number;
  source: "google_places";
  attributions: { name: string; url: string }[];
};

export type ItineraryAccess = {
  route_position: ItineraryCoordinate & { fraction: number };
  access_coordinate: ItineraryCoordinate | null;
  coordinate_status: "provisional" | "verified" | "invalid";
  permission: "unknown" | "permitted" | "prohibited";
  passenger_location_verified: boolean;
  landmark: ItineraryLandmark | null;
  /** Street corner and landmark from OpenStreetMap or the merchant. Null when neither is close. */
  spot_name?: {
    corner: string | null;
    landmark: string | null;
    /** Where the landmark is. Older servers do not send it. */
    landmark_location?: ItineraryCoordinate | null;
  } | null;
};

/** A place from OpenStreetMap to look for during a ride. */
export type ItineraryRideLandmark = {
  name: string;
  location: ItineraryCoordinate;
  meters_before_stop: number;
};

export type ItineraryRide = {
  variant_id: number;
  geometry_revision: string;
  route_code: string;
  alternative_route_codes?: string[];
  /** Alternatives that leave the drawn streets before the same stop. Older servers do not send them. */
  other_street_route_codes?: string[];
  route_alignment_status: RouteAlignmentStatus;
  route_provenance: string | null;
  direction: { from: string; toward: string };
  /** A place at or after the drop-off that every route for this ride is heading to. Older servers do not send it. */
  heading_landmark?: string | null;
  boarding: ItineraryAccess;
  alighting: ItineraryAccess;
  ride_distance_meters: number;
  geometry: ItineraryCoordinate[];
  /** Places along the ride, in travel order. Older servers do not send them. */
  passing_landmarks?: ItineraryRideLandmark[];
  /** The place that tells the passenger to get ready. Older servers do not send it. */
  get_ready_landmark?: ItineraryRideLandmark | null;
};

type ItineraryTransfer = {
  from_variant_id: number;
  to_variant_id: number;
  validation_status: "provisional" | "pedestrian_validated" | "non_walkable";
  passenger_access_verified: boolean;
  passenger_ready: boolean;
  centerline_gap_meters: number;
  alighting_route_fraction: number;
  boarding_route_fraction: number;
  walk: ItineraryWalk;
};

export type ItineraryDetail = ItineraryContext &
  ItineraryStatus & {
    access_walk: ItineraryWalk;
    egress_walk: ItineraryWalk;
    ride_legs: ItineraryRide[];
    transfers: ItineraryTransfer[];
    /** Approved arrival point with the merchant's directions to the entrance. */
    arrival_landmark?: ArrivalLandmark | null;
    totals: ItineraryTotals;
  };
