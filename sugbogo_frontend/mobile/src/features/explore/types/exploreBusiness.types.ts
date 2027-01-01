import type { BusinessSentimentRating } from "./businessRating.types";
import type {
  SpecialtyTagColor,
  SpecialtyTagIcon,
} from "@/shared/types/specialtyTag.types";

export type ExploreBusinessCluster = {
  id: number;
  name: string;
  icon: string;
};

export type ExploreBusinessCategory = {
  id: number;
  name: string;
};

export type ExploreBusinessSpecialtyTag = {
  id: number;
  name: string;
  color: SpecialtyTagColor;
  icon: SpecialtyTagIcon | null;
  vouch_count: number;
  is_vouched: boolean;
};

export type ExploreBusinessLocation = {
  address: string;
  barangay?: string;
  city: string;
  province: string;
  latitude: number;
  longitude: number;
};

export type ExploreBusiness = {
  sentiment_rating?: BusinessSentimentRating | null;
  is_hidden_gem?: boolean;
  id: number;
  business_name: string;
  cover_photo_url: string | null;
  display_cover_photo_url: string | null;
  review_count: number;
  is_pocketed: boolean;
  cluster: ExploreBusinessCluster;
  category: ExploreBusinessCategory;
  specialty_tags: ExploreBusinessSpecialtyTag[];
  location: ExploreBusinessLocation;
  /** Present only in the Open Now preview; null when the place is already open. */
  next_opening?: BusinessNextOpening | null;
};

/** The next listed opening in Philippine time, such as 08:00:00 tomorrow. */
export type BusinessNextOpening = {
  day: "today" | "tomorrow";
  time: string;
};

export type OpenNowPreviewMode =
  "open_nearby" | "open_farther" | "opening_soon";

export type OpenNowPreview = {
  mode: OpenNowPreviewMode;
  items: ExploreBusiness[];
};

export type ExploreSpecialty = {
  id: number;
  name: string;
  color: SpecialtyTagColor;
  icon: string;
  business_count: number;
};

export type DiscoveryShortcut = {
  id: number;
  title: string;
  subtitle: string;
  business_count: number;
  cluster: ExploreBusinessCluster;
};

export type RecommendationReason = {
  type: "specialty_tag" | "category" | "cluster";
  id: number;
  label: string;
};

export type RecommendationBusiness = ExploreBusiness & {
  recommendation_reason: RecommendationReason | null;
};

export type ExploreBusinessPagination = {
  page: number;
  page_size: number;
  total_items: number;
  total_pages: number;
  has_next: boolean;
  has_previous: boolean;
};

export type ExploreBusinessListResponse = {
  items: ExploreBusiness[];
  pagination: ExploreBusinessPagination;
};

export type DiscoveryResultsResponse = ExploreBusinessListResponse & {
  used_fuzzy_fallback?: boolean;
};

export type ExploreResultsCriteria = {
  search: string;
  clusterId: number | null;
  categoryIds: number[];
  specialtyTagId: number | null;
};

export type ExploreCollectionType =
  "hidden-gems" | "interests" | "new-businesses";

export type ExploreCollectionCriteria = {
  clusterId: number | null;
  categoryIds: number[];
  specialtyTagId: number | null;
};

export type ExploreFilterCluster = ExploreBusinessCluster;

export type ExploreFilterCategory = ExploreBusinessCategory & {
  cluster_id: number;
};

export type ExploreFilterSpecialty = {
  id: number;
  name: string;
  color: SpecialtyTagColor;
  icon: string;
};

export type ExploreFilterOptions = {
  clusters: ExploreFilterCluster[];
  categories: ExploreFilterCategory[];
  specialty_tags: ExploreFilterSpecialty[];
};

export type ExploreCollectionBusiness = ExploreBusiness & {
  recommendation_reason?: RecommendationReason | null;
};

export type ExploreCollectionBusinessListResponse = {
  items: ExploreCollectionBusiness[];
  pagination: ExploreBusinessPagination;
};

export type RecommendationBusinessListResponse = {
  is_personalized?: boolean;
  items: RecommendationBusiness[];
  pagination: ExploreBusinessPagination;
};

export type ExploreBusinessPhoto = {
  id: number;
  photo_url: string;
  category: string;
};

export type ExploreOperatingHours = {
  id: number;
  day: string;
  is_open: boolean;
  is_24_hours: boolean;
  open_time: string | null;
  close_time: string | null;
};

export type ExploreBusinessLandmark = {
  name: string;
  latitude: number;
  longitude: number;
  is_arrival_point: boolean;
  access_directions: string;
};

export type ExploreBusinessDetail = ExploreBusiness & {
  access_directions?: string;
  landmarks?: ExploreBusinessLandmark[];
  review_insights?: BusinessReviewInsights | null;
  review_insight_regeneration?: ReviewInsightRegeneration | null;
  description: string | null;
  contact_number: string;
  email: string | null;
  website: string | null;
  photos: ExploreBusinessPhoto[];
  operating_hours: ExploreOperatingHours[];
  is_own_business: boolean;
  has_own_review: boolean;
};

export type FrequentMention = {
  label: string;
  count: number;
};

export type ReviewInsightRegeneration = {
  status: "untracked" | "idle" | "scheduled" | "processing" | "retry_wait";
  is_outstanding: boolean;
  requested_revision: number | null;
  completed_revision: number | null;
  run_after: string | null;
  content_available: boolean;
  content_is_current: boolean;
};

export type BusinessReviewInsights = {
  regeneration?: ReviewInsightRegeneration | null;
  state: "pending" | "insufficient_reviews" | "ready" | "outdated";
  state_message: string | null;
  content_available: boolean;
  narrative: string | null;
  review_count: number;
  eligible_review_count: number;
  minimum_eligible_review_count: number;
  analyzed_review_count: number;
  classified_review_count: number;
  has_sufficient_sentiment_data: boolean;
  is_sampled: boolean;
  frequent_mentions: FrequentMention[];
  coverage_start: string | null;
  coverage_end: string | null;
  generated_at: string | null;
  sentiment_computed_at: string | null;
  updated_at: string | null;
};

export type ExploreMapBusiness = {
  id: number;
  business_name: string;
  cover_photo_url: string | null;
  category_name: string;
  cluster_name: string;
  cluster_icon: string;
  location: string;
  latitude: number;
  longitude: number;
};
