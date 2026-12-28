import { formatCount } from "../../analytics/utils/presentation";

const CHANGE_TYPES = [
  ["business_name", "name"],
  ["classification", "classification"],
  ["location", "location"],
];

/** Plain explanations shown by the info icon beside each Dashboard title. */
export const dashboardInformation = {
  "Platform Overview": {
    text: "Active Accounts and Active Businesses are current totals. Reviews Published and Vouches Created count the last 7 days, including today so far, and compare them with the same period 7 days earlier.",
  },
  "Platform Activity Trend": {
    text: "Applications, reviews, and vouches recorded in the last 7 days, including today so far. These are events, not people. Select a name above the chart to show only that line.",
  },
  "User Distribution": {
    text: "Registered accounts by role. All account statuses are included, and each account is counted once by its current role.",
  },
  "Priority Worklist": {
    text: "Up to 5 pending items, not the full list. Overdue applications come first, then applications close to the deadline, then the oldest pending work. Times are in Philippine time.",
  },
  "Application Review Aging": {
    text: "Submitted applications, grouped by how many weekdays they have waited. The submission day and weekends are not counted. Holidays still count.",
  },
  "Recent Administrative Decisions": {
    text: "The latest 5 decisions recorded by admins, not the full history. Names may be the current ones. Times are in Philippine time.",
  },
  "Discovery Score Health": {
    text: "Shows how up to date the Discovery Scores of active businesses are. One business can be in more than one count.",
    items: [
      { label: "Fresh", text: "updated within the last 26 hours" },
      { label: "Stale", text: "last updated more than 26 hours ago" },
      { label: "Pending", text: "waiting for a score update" },
      { label: "Failed", text: "a score update recorded an error" },
    ],
  },
};

/** Lists the pending change requests by type, leaving out empty types. */
function changeBreakdown(byType) {
  const available = CHANGE_TYPES.every(
    ([type]) => Number.isInteger(byType?.[type]) && byType[type] >= 0,
  );
  if (!available) {
    return "Breakdown unavailable";
  }

  const counts = CHANGE_TYPES.filter(([type]) => byType[type] > 0).map(
    ([type, name]) => `${formatCount(byType[type])} ${name}`,
  );
  return counts.length > 0 ? counts.join(" · ") : "No pending changes";
}

/** Explains each Administrative Queues card, using the loaded counts. */
export function queueInformation(summary) {
  const text =
    "Open review workflows and pending cases. One review can appear in more than one card.";
  if (!summary) {
    return { text };
  }

  const unknownAge = summary.applications?.aging?.unknown_age;
  return {
    text,
    items: [
      {
        label: "Applications",
        text: `submitted by merchants and waiting for a decision${unknownAge > 0 ? ` · ${formatCount(unknownAge)} age unavailable` : ""}`,
      },
      {
        label: "Change Requests",
        text: changeBreakdown(summary.change_requests?.by_type),
      },
      {
        label: "Review moderation",
        text: "reviews being checked, including automated processing",
      },
      {
        label: "Reported reviews",
        text: "reviews with at least one pending report",
      },
      {
        label: "Disputes",
        text: "merchant disputes about a review, awaiting resolution",
      },
    ],
  };
}
