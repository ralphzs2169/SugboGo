import { Flag, Heart, MessageSquareText, ShieldQuestion } from "lucide-react";

import SummaryMetricCard from "@/features/admin-panel/components/SummaryMetricCard";
import UserDetailHeading from "./UserDetailHeading";

const METRIC_CONFIG = {
  reviews: {
    icon: MessageSquareText,
    label: "Reviews Submitted",
    description: "All statuses",
  },
  vouches: {
    icon: Heart,
    label: "Non-withdrawn Vouches",
    description: "Includes flagged or invalid",
  },
  reports: {
    icon: Flag,
    label: "Reports Submitted",
    description: "Includes withdrawn reports",
  },
  review_disputes: {
    icon: ShieldQuestion,
    label: "Review Disputes",
    description: "All statuses",
  },
};

export default function UserActivitySummary({ summary = {}, role }) {
  const metrics = Object.entries(METRIC_CONFIG).filter(
    ([key]) => key !== "review_disputes" || role === "merchant",
  );

  return (
    <section aria-label="Activity summary" className="min-w-0 rounded-xl border border-stroke bg-background p-4 sm:p-5">
      <UserDetailHeading icon={MessageSquareText} title="Activity Summary" information="Reviews, vouches, reports, and review disputes submitted by this user. Every status is counted, except vouches the user withdrew." />

      <div className={`grid min-w-0 grid-cols-1 gap-4 ${
        metrics.length === 4 ? "sm:grid-cols-2 2xl:grid-cols-4" : "sm:grid-cols-3"
      }`}>
        {metrics.map(([key, metric]) => (
          <SummaryMetricCard
            key={key}
            title={metric.label}
            icon={metric.icon}
            value={summary[key] ?? "—"}
            caption={metric.description}
          />
        ))}
      </div>
    </section>
  );
}
