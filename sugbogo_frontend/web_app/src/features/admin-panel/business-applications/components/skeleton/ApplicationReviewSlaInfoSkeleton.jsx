/**
 * Displays a loading placeholder matching the application review SLA
 * information panel while analytics data is being loaded.
 */
export default function ApplicationReviewSlaInfoSkeleton() {
  const base = "animate-pulse rounded bg-skeleton";

  return (
    <div className="mb-6 overflow-hidden rounded-xl border border-info/20 bg-info/5">
      {/* SLA header */}
      <div className="flex items-center gap-3 p-4 sm:px-5">
        <div className={`${base} h-9 w-9 shrink-0 rounded-lg`} />

        <div className="min-w-0 flex-1 space-y-2">
          <div className={`${base} h-4 w-40`} />
          <div className={`${base} h-3 w-48`} />
        </div>

        <div className={`${base} h-4 w-4 shrink-0 rounded-full`} />
      </div>
    </div>
  );
}
