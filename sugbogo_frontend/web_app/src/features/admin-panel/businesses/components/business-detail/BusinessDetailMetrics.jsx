import { Bookmark, Eye, Heart, MessageSquare } from "lucide-react";
import InfoTooltip from "@/features/admin-panel/components/InfoTooltip";
import SummaryMetricCard from "@/features/admin-panel/components/SummaryMetricCard";
import SpecialtyTagChip, { colorClasses } from "@/shared/components/SpecialtyTagChip";

/** Present exactly four server-owned metrics with visits availability isolated to its card. */
export default function BusinessDetailMetrics({ business, visits }) {
  const support = business.current_specialty_support ?? [];
  const largestCount = Math.max(1, ...support.map((tag) => tag.valid_vouches));
  const report = visits.data;
  const visitCount =
    !visits.error && report?.meta?.availability !== "unavailable"
      ? report?.totals?.profile_visits
      : null;
  const coverage =
    "Recorded business profile visits over the last 30 days. " +
    "They are not physical visits, and some visits may not have been recorded.";
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
      {/* Current relational metrics; the wider card keeps specialty names readable. */}
      <div className="min-w-0 xl:col-span-2 [&>div]:h-full">
        <SummaryMetricCard
          title="Current specialty vouches"
          icon={Heart}
          value={business.current_specialty_vouch_count}
          caption="Valid vouches"
          visualization={support.length > 0 && (
            <ul className="w-3/5 min-w-0 shrink-0 space-y-2 border-l border-stroke pl-3 text-xs">
              {support.map((tag) => {
                const specialty = business.specialty_tags?.find(
                  (item) => item.id === tag.specialty_id,
                );
                const palette = colorClasses[specialty?.color] ?? colorClasses.blue;
                const textColor = palette.split(" ").find(
                  (className) => className.startsWith("text-"),
                );
                return (
                  <li
                    key={tag.specialty_id}
                    className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(24px,1fr)_auto] items-center gap-2"
                  >
                    <div className="min-w-0 [&>span]:max-w-full [&>span>span]:truncate" title={tag.specialty_name}>
                      <SpecialtyTagChip
                        tag={{ ...specialty, name: tag.specialty_name }}
                        size="small"
                      />
                    </div>
                    <div className={`h-2 overflow-hidden rounded-full bg-surface-muted ${textColor}`} aria-hidden="true">
                      <div
                        className="h-full rounded-full bg-current"
                        style={{ width: `${(tag.valid_vouches / largestCount) * 100}%` }}
                      />
                    </div>
                    <span className="text-right text-xs font-semibold tabular-nums text-text-primary">
                      {tag.valid_vouches}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        />
      </div>
      <SummaryMetricCard
        title="Published reviews"
        value={business.published_review_count}
        icon={MessageSquare}
        caption="All time"
      />
      <SummaryMetricCard
        title="Currently saved"
        value={business.current_saved_count}
        icon={Bookmark}
        caption="Accounts with it in a Pocket"
      />
      {/* Optional recorded profile activity */}
      <SummaryMetricCard
        title="Profile visits"
        value={visits.isPending ? "Loading…" : visitCount}
        icon={Eye}
        headerAction={
          <InfoTooltip size="sm" title="recorded profile visits" text={coverage} />
        }
        caption={
          <span className="flex flex-wrap gap-x-2">
            Last 30 days
            {report?.meta?.generated_at && (
              <span className="sr-only">
                Analytics queried at {report.meta.generated_at}
              </span>
            )}
            {!visits.isPending && (visitCount == null || visits.error) && (
              <button
                type="button"
                onClick={() => visits.refetch()}
                disabled={visits.isFetching}
                className="cursor-pointer font-semibold text-primary hover:underline disabled:opacity-60"
              >
                {visits.isFetching ? "Retrying…" : "Retry profile visits"}
              </button>
            )}
          </span>
        }
      />
    </div>
  );
}
