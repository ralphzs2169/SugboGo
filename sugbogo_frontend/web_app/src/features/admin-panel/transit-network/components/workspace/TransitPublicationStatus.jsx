import Button from "@/shared/components/Button";

import { useTransitPublication } from "../../hooks/transitPublicationContext";

const labels = {
  pending: "Pending",
  processing: "Processing",
  ready: "Finalizing publication",
  published: "Published",
  failed: "Failed",
  superseded: "Superseded",
};

function summarizeChanges(changes) {
  return [["routes", "route"], ["directions", "direction"], ["points", "stop"]]
    .flatMap(([key, label]) => {
      const change = changes?.[key];
      const count = (change?.upserted_ids?.length ?? 0) + (change?.deleted_ids?.length ?? 0);
      return count ? [`${count} ${label}${count === 1 ? "" : "s"}`] : [];
    })
    .join(" · ");
}

export default function TransitPublicationStatus() {
  const {
    mode, loading, unknown, job, jobError, busy, uncertain, outstanding, paused, recoveredPublication,
    refreshStatus, recoverSubmission, retryPublication,
  } = useTransitPublication();
  if (!unknown && mode.enabled === false && !paused) return null;

  const jobStatus = labels[job?.state];
  const unavailable = (unknown && !loading) || Boolean(jobError);
  const summary = summarizeChanges(job?.changes);
  const hasTotal = Number.isFinite(job?.total_pairs) && job.total_pairs >= 0
    && Number.isFinite(job.completed_pairs);
  const hasCounts = job?.reused_pairs != null || job?.calculated_pairs != null;
  let message = "Published transit records are ready for changes.";
  if (unknown) message = loading ? "Checking publication status…" : "Publication status is unavailable. Refresh it before submitting changes.";
  else if (paused) message = "Publication is paused. The original submission is retained for when it resumes.";
  else if (jobError) message = "The tracked job’s current status is unavailable. Refresh to check again.";
  else if (uncertain) message = "The last submission could not be confirmed. Check it before sending another change.";
  else if (outstanding) message = "The current network stays live until this publication finishes.";
  else if (job?.state === "failed") message = job.failure || "Publication failed. The current network is unchanged.";
  else if (job?.state === "superseded") message = job.failure || "Review the current network before submitting again.";
  else if (job?.state === "published") message = recoveredPublication
    ? "Changes are live. Save the matching draft to finish in its editor."
    : "Changes are live.";
  else if (mode.enabled && mode.active_revision_id == null) message = "There is no active transit revision to edit.";

  return (
    <section aria-label="Transit publication" className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-stroke bg-surface px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="font-semibold text-text-primary">Transit publication</span>
          {jobStatus && !unavailable && (
            <span className={job.state === "failed" ? "font-semibold text-danger" : "font-semibold text-primary"}>
              {jobStatus}
            </span>
          )}
          {job && <span className="text-text-secondary">{job.source === "approved_seed" ? "Approved seed import" : "Admin change"}</span>}
          {summary && <span className="text-text-secondary">{summary}</span>}
        </div>
        <p role="status" className="mt-1 text-xs text-text-secondary">{message}</p>
        {(hasTotal || hasCounts) && (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
            {hasTotal && (
              <>
                {job.total_pairs > 0 && (
                  <progress aria-label="Route pairs processed" value={job.completed_pairs} max={job.total_pairs} className="h-2 w-24 accent-primary" />
                )}
                <span>{job.completed_pairs} of {job.total_pairs} route pairs</span>
              </>
            )}
            {job?.reused_pairs != null && <span>{job.reused_pairs} reused</span>}
            {job?.calculated_pairs != null && <span>{job.calculated_pairs} calculated</span>}
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {unavailable && <Button variant="secondary" size="sm" onClick={refreshStatus}>Refresh status</Button>}
        {uncertain && !unknown && mode.enabled && (
          <Button variant="secondary" size="sm" disabled={busy} onClick={recoverSubmission}>Check submission</Button>
        )}
        {!unknown && !jobError && mode.enabled && job?.retryable === true && (
          <Button variant="secondary" size="sm" disabled={busy} onClick={retryPublication}>Retry publication</Button>
        )}
      </div>
    </section>
  );
}
