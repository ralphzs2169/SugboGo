/**
 * Every Merchant Plus benefit that is already available in the app.
 * Add an entry only after its feature works; never list planned features.
 */
export const MERCHANT_PLUS_BENEFITS = [
  {
    id: "peers",
    group: "compare",
    title: "Peer comparisons",
    icon: "account-group-outline",
    detail: "Compare with similar businesses",
  },
  {
    id: "previous-period",
    group: "compare",
    title: "Changes over time",
    icon: "compare-horizontal",
    detail: "See what changed since the previous period",
  },
  {
    id: "discovery-sources",
    group: "understand",
    title: "Where visits came from",
    icon: "compass-outline",
    detail: "See where explorers opened your profile",
  },
  {
    id: "timing",
    group: "understand",
    title: "Visit timing",
    icon: "clock-outline",
    detail: "See recorded visits by day and hour",
  },
  {
    id: "pocket",
    group: "understand",
    title: "Pocket trends",
    icon: "bookmark-outline",
    detail: "Track how often explorers save your business",
  },
  {
    id: "specialties",
    group: "understand",
    title: "Specialty trends",
    icon: "trending-up",
    detail: "Track how specialty support changes",
  },
  {
    id: "reviews",
    group: "understand",
    title: "Review performance",
    icon: "comment-text-outline",
    detail: "Track new reviews, reply rate, and reply time",
  },
  {
    id: "export",
    group: "share",
    title: "PDF report",
    icon: "download-outline",
    detail: "Save or share your results for 7, 30, or 90 days",
  },
] as const;
