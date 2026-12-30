import {
  ChevronRight,
  ClipboardList,
  FilePenLine,
  Flag,
  Gavel,
  ShieldCheck,
} from "lucide-react";
import { Link } from "react-router-dom";
import { formatCount } from "../../analytics/utils/presentation";
import {
  dashboardLinkClass,
  dashboardQueues,
} from "../utils/dashboardPresentation";

const ICON_TONES = {
  applications: "bg-primary/15 text-primary",
  changes: "bg-info/15 text-info",
  moderation: "bg-neutral/15 text-neutral",
  reports: "bg-danger/15 text-danger",
  disputes: "bg-neutral/15 text-text-secondary",
};

const BADGE_CLASS =
  "relative z-10 inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5";

/** Present compact queue inventories with verified navigation and data-driven overdue emphasis. */
export default function NeedsAttention({ summary }) {
  const aging = summary.applications?.aging;
  const hasOverdue = aging?.overdue > 0;

  const cards = [
    {
      key: "applications",
      label: "Applications",
      description: "Awaiting review",
      value: summary.applications?.pending_review,
      to: dashboardQueues.applications,
      icon: ClipboardList,
      urgent: hasOverdue,
      ariaDetail: hasOverdue ? `, ${formatCount(aging.overdue)} overdue` : "",
      badges: (
        <>
          {hasOverdue && (
            <Link
              to={`${dashboardQueues.applications}&queue_status=overdue`}
              aria-label={`${formatCount(aging.overdue)} overdue applications`}
              className={`${dashboardLinkClass} ${BADGE_CLASS} bg-danger/15`}
            >
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-danger"
              />
              <span className="text-xs">
                {formatCount(aging.overdue)} overdue
              </span>
            </Link>
          )}
          {aging?.approaching > 0 && (
            <Link
              to={`${dashboardQueues.applications}&queue_status=approaching`}
              aria-label={`${formatCount(aging.approaching)} applications approaching deadline`}
              className={`${dashboardLinkClass} ${BADGE_CLASS} bg-neutral/15`}
            >
              <span className="text-xs">
                {formatCount(aging.approaching)} approaching
              </span>
            </Link>
          )}
          {!aging && (
            <span className="text-xs text-text-secondary">
              Aging unavailable
            </span>
          )}
        </>
      ),
    },
    {
      key: "changes",
      label: "Change Requests",
      description: "Pending requests",
      value: summary.change_requests?.pending_total,
      to: dashboardQueues.changes,
      icon: FilePenLine,
    },
    {
      key: "moderation",
      label: "Review moderation",
      description: "Under review",
      value: summary.reviews_under_review,
      to: dashboardQueues.underReview,
      icon: ShieldCheck,
    },
    {
      key: "reports",
      label: "Reported reviews",
      description: "Pending cases",
      value: summary.reported_review_cases,
      to: dashboardQueues.reports,
      icon: Flag,
    },
    {
      key: "disputes",
      label: "Disputes",
      description: "Pending disputes",
      value: summary.pending_disputes,
      to: dashboardQueues.disputes,
      icon: Gavel,
    },
  ];

  return (
    <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-5">
      {/* Current queue inventories stay distinct, including overlapping review workflows */}
      {cards.map(
        ({
          key,
          label,
          description,
          value,
          to,
          icon: Icon,
          urgent,
          ariaDetail = "",
          badges,
        }) => (
          <article
            key={key}
            className={`group relative flex min-w-0 cursor-pointer flex-col rounded-xl border bg-background p-3 transition-colors hover:bg-surface-hover active:bg-surface-muted ${urgent ? "border-danger/40 hover:border-danger/60" : "border-stroke hover:border-stroke-strong"}`}
          >
            <div className="flex items-center gap-2.5">
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${ICON_TONES[key]}`}
              >
                <Icon aria-hidden="true" className="h-4 w-4" />
              </span>
              <h3 className="min-w-0 flex-1 break-words text-sm font-medium text-text-primary">
                <Link
                  to={to}
                  className="cursor-pointer after:absolute after:inset-0 after:rounded-xl hover:text-primary focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-info"
                  aria-label={`${label}: ${formatCount(value)}${ariaDetail}. Open queue`}
                >
                  {label}
                </Link>
              </h3>
              <ChevronRight
                aria-hidden="true"
                className="h-4 w-4 shrink-0 text-text-secondary transition-transform group-hover:translate-x-0.5 group-hover:text-text-primary"
              />
            </div>

            {/* Bottom alignment keeps the numbers level when a title wraps. */}
            <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-2">
              <p className="text-2xl font-semibold tabular-nums tracking-tight text-text-primary">
                {formatCount(value)}
              </p>
              {badges && (
                <div className="flex flex-wrap items-center gap-1">{badges}</div>
              )}
            </div>
            <p className="mt-0.5 text-xs text-text-secondary">{description}</p>
          </article>
        ),
      )}
    </div>
  );
}
