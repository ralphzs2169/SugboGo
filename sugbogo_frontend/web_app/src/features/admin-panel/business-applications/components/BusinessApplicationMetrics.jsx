import { ClipboardList, Clock, Hourglass, TriangleAlert } from "lucide-react";

import SummaryMetricCard from "@/features/admin-panel/components/SummaryMetricCard";

/** Displays current review workload and urgency using backend queue metrics. */
export default function BusinessApplicationMetrics({
  pendingReview,
  approachingSla,
  overdue,
  oldestPendingBusinessDays,
  onFilterQueue,
}) {
  const metrics = [
    {
      title: "Pending Review",
      icon: ClipboardList,
      value: pendingReview ?? "—",
      caption: "Applications awaiting a decision",
      queueStatus: "",
    },
    {
      title: "Approaching SLA",
      icon: Clock,
      value: approachingSla ?? "—",
      tone: "text-warning",
      caption: "3–4 business days",
      queueStatus: "approaching",
    },
    {
      title: "Overdue",
      icon: TriangleAlert,
      value: overdue ?? "—",
      tone: "text-danger",
      caption: "5+ business days",
      queueStatus: "overdue",
    },
    {
      title: "Oldest Pending",
      icon: Hourglass,
      value: oldestPendingBusinessDays ?? "—",
      unit: oldestPendingBusinessDays == null ? undefined : "business days",
      caption: "Longest unresolved application",
    },
  ];

  return (
    <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {metrics.map((metric) => (
        <div key={metric.title} className="relative">
          <SummaryMetricCard
            title={metric.title}
            icon={metric.icon}
            value={metric.value}
            unit={metric.unit}
            tone={metric.tone}
            caption={metric.caption}
          />
          {onFilterQueue && metric.queueStatus !== undefined && (
            <button
              type="button"
              aria-label={`Filter applications: ${metric.title}`}
              onClick={() => onFilterQueue(metric.queueStatus)}
              className="absolute inset-0 cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            />
          )}
        </div>
      ))}
    </div>
  );
}
