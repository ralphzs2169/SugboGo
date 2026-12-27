import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";

import { useAuthStore } from "@/features/auth/storage/auth.store";

import { TransitPublicationContext } from "../../hooks/transitPublicationContext";
import { transitQueryKeys } from "../../hooks/transitQueryKeys";
import {
  isOutstandingPublication,
  isTerminalPublication,
  transitPublicationQuery,
  useTransitPublicationJob,
  useTransitPublicationMode,
} from "../../hooks/useTransitQueries";
import {
  fetchJeepneyRoute,
  fetchRouteVariant,
  fetchTransitPoint,
  fetchTransitPublicationJob,
  retryTransitPublicationJob,
  stageTransitRecord,
} from "../../services/transitNetworkService";

const publishedCollections = {
  routes: [transitQueryKeys.routes, "routes", fetchJeepneyRoute],
  "route-variants": [transitQueryKeys.variants, "directions", fetchRouteVariant],
  "transit-points": [transitQueryKeys.transitPoints, "points", fetchTransitPoint],
};
const conflictMessages = {
  TRANSIT_BASE_CHANGED: "The published network changed. Review the refreshed records, then submit your edits again.",
  TRANSIT_PUBLICATION_OUTSTANDING: "Another transit publication is in progress. Wait for it to finish before submitting again.",
  TRANSIT_IDEMPOTENCY_CONFLICT: "This submission key belongs to a different request. Review the published network before submitting again.",
  TRANSIT_RETRY_CONFLICT: "This job is no longer eligible for retry. Check its current status.",
};

function errorMessage(message, code) {
  return Object.assign(new Error(message), { response: { data: { message, code } } });
}

function readActivity(storageKey) {
  try {
    const activity = JSON.parse(sessionStorage.getItem(storageKey));
    if (!activity || typeof activity !== "object") return {};
    const request = activity.attempt?.request;
    if (request && (!Object.hasOwn(publishedCollections, request.collection)
      || !["post", "patch", "delete"].includes(request.method)
      || (request.id != null && !/^\d+$/.test(String(request.id))))) {
      return {};
    }
    return activity;
  } catch {
    return {};
  }
}

function isUncertain(error) {
  return !error.response || error.response.status >= 500
    || ["NETWORK_ERROR", "REQUEST_TIMEOUT"].includes(error.response.data?.code);
}

function describeJobFailure(job) {
  const fallback = job.state === "superseded"
    ? "This request was superseded. Review the published network before trying again."
    : "Transit publication failed. Your edits are still available.";
  return errorMessage(job.failure || fallback);
}

function refreshInventory(client) {
  return Promise.all(Object.values(publishedCollections).map(([queryKey]) =>
    client.invalidateQueries({ queryKey: queryKey() }),
  ));
}

export default function TransitPublicationProvider({ children }) {
  const actor = useAuthStore((state) => state.user?.id);
  return <PublicationSession key={actor ?? "session"} actor={actor}>{children}</PublicationSession>;
}

function PublicationSession({ actor, children }) {
  const client = useQueryClient();
  const storageKey = `sugbogo.transit.publication.${actor ?? "session"}`;
  const [activity, setActivity] = useState(() => readActivity(storageKey));
  const activityRef = useRef(activity);
  const mounted = useRef(false);
  const waiting = useRef(null);
  const task = useRef(null);
  const [busy, setBusy] = useState(false);
  const modeQuery = useTransitPublicationMode();
  const mode = modeQuery.data;
  const trackedId = activity.waitingId ?? mode?.outstanding_job_id ?? activity.jobId;
  const jobQuery = useTransitPublicationJob(trackedId, mode?.enabled === true);
  const job = jobQuery.data;
  const seenRevision = useRef(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      waiting.current?.cancel();
    };
  }, []);

  useEffect(() => {
    if (!mode?.enabled || mode.active_revision_id == null) return;
    if (seenRevision.current !== null && seenRevision.current !== mode.active_revision_id) {
      void refreshInventory(client);
    }
    seenRevision.current = mode.active_revision_id;
  }, [client, mode?.enabled, mode?.active_revision_id]);

  const updateActivity = useCallback((update, requireStorage = false) => {
    const next = { ...activityRef.current, ...update };
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ jobId: next.jobId, attempt: next.attempt }));
    } catch {
      if (requireStorage) {
        throw errorMessage("This browser cannot retain a transit submission for safe retry. Enable session storage and try again.");
      }
    }
    activityRef.current = next;
    if (mounted.current) setActivity(next);
  }, [storageKey]);

  useEffect(() => {
    const id = mode?.outstanding_job_id;
    if (!id) return;
    queueMicrotask(() => {
      if (mounted.current && activityRef.current.jobId !== id
        && client.getQueryData(transitQueryKeys.publication())?.outstanding_job_id === id) {
        updateActivity({ jobId: id });
      }
    });
  }, [client, mode?.outstanding_job_id, updateActivity]);

  useEffect(() => {
    if (job?.state === "published" && mode?.outstanding_job_id === job.id) {
      void client.invalidateQueries({ queryKey: transitQueryKeys.publication() });
    }
  }, [client, job?.id, job?.state, mode?.outstanding_job_id]);

  function ensureMounted() {
    if (!mounted.current) throw errorMessage("This transit editor has closed.");
  }

  function readMode() {
    return client.fetchQuery(transitPublicationQuery());
  }

  function readJob(id) {
    return client.fetchQuery({
      queryKey: transitQueryKeys.publicationJob(id),
      queryFn: ({ signal }) => fetchTransitPublicationJob(id, { signal }),
      staleTime: 0,
      retry: false,
    });
  }

  async function refreshPublished() {
    await Promise.all([
      refreshInventory(client),
      client.invalidateQueries({ queryKey: transitQueryKeys.publication() }),
    ]);
  }

  async function reportConflict(error, review) {
    const code = error.response?.data?.code;
    if (code === "TRANSIT_BASE_CHANGED") {
      await refreshPublished();
      const latest = client.getQueryData(transitQueryKeys.publication());
      if (review && latest?.enabled) review.revision = latest.active_revision_id;
    } else if (conflictMessages[code]) {
      await client.invalidateQueries({ queryKey: transitQueryKeys.publication() });
    }
    if (conflictMessages[code]) throw errorMessage(conflictMessages[code], code);
    throw error;
  }

  function waitForJob(initial) {
    if (isTerminalPublication(initial)) return Promise.resolve(initial);
    const queryKey = transitQueryKeys.publicationJob(initial.id);
    updateActivity({ waitingId: initial.id });
    return new Promise((resolve, reject) => {
      const unsubscribe = client.getQueryCache().subscribe(check);
      waiting.current = { cancel: () => finish(reject, errorMessage("This transit editor has closed.")) };
      function finish(callback, value) {
        unsubscribe();
        waiting.current = null;
        if (mounted.current) updateActivity({ waitingId: null });
        callback(value);
      }
      function check() {
        const current = client.getQueryData(queryKey);
        if (isTerminalPublication(current)) finish(resolve, current);
      }
      check();
    });
  }

  async function accept(attempt, review) {
    try {
      const accepted = await stageTransitRecord(attempt);
      ensureMounted();
      if (!accepted?.id || (!isOutstandingPublication(accepted) && !isTerminalPublication(accepted))) {
        throw errorMessage("The submission could not be confirmed. Use Check submission before trying again.");
      }
      client.setQueryData(transitQueryKeys.publicationJob(accepted.id), accepted);
      updateActivity({ jobId: accepted.id, attempt: { ...attempt, jobId: accepted.id } });
      void client.invalidateQueries({ queryKey: transitQueryKeys.publication() });
      return accepted;
    } catch (error) {
      if (!mounted.current) throw error;
      if (isUncertain(error) || error.response?.status == null) {
        throw errorMessage("The submission could not be confirmed. Use Check submission to recover the original request.");
      }
      updateActivity({ attempt: null });
      return reportConflict(error, review);
    }
  }

  async function exclusive(callback) {
    if (task.current) throw errorMessage("A transit submission is already being checked.");
    task.current = true;
    setBusy(true);
    try {
      return await callback();
    } finally {
      task.current = null;
      if (mounted.current) setBusy(false);
    }
  }

  function submit(request, legacyWrite, review) {
    return exclusive(async () => {
      const current = await readMode();
      ensureMounted();
      const previous = activityRef.current.attempt;
      if (current?.enabled === false && !previous) {
        return { record: await legacyWrite(), staged: false };
      }
      if (current?.enabled !== true) {
        throw errorMessage("Transit publication status is unavailable. Refresh its status before submitting.");
      }

      const sameRequest = previous && JSON.stringify(previous.request) === JSON.stringify(request);
      let initial;
      if (sameRequest) {
        initial = previous.jobId ? await readJob(previous.jobId) : await accept(previous, review);
      } else {
        if (previous && !previous.jobId) {
          throw errorMessage("Check the previous submission before sending a different change.");
        }
        if (current.outstanding_job_id != null || isOutstandingPublication(job)) {
          throw errorMessage(conflictMessages.TRANSIT_PUBLICATION_OUTSTANDING);
        }
        if (current.active_revision_id == null) {
          throw errorMessage("There is no active transit revision to edit.");
        }
        if (review?.revision !== current.active_revision_id) {
          return reportConflict(errorMessage(conflictMessages.TRANSIT_BASE_CHANGED, "TRANSIT_BASE_CHANGED"), review);
        }
        const key = globalThis.crypto?.randomUUID?.();
        if (!key) throw errorMessage("Open Admin Web on HTTPS to submit transit changes safely.");
        const attempt = {
          request: JSON.parse(JSON.stringify(request)),
          revision: current.active_revision_id,
          key,
        };
        updateActivity({ attempt }, true);
        initial = await accept(attempt, review);
      }

      ensureMounted();
      const outcome = await waitForJob(initial);
      ensureMounted();
      if (outcome.state !== "published") {
        if (outcome.state === "superseded") {
          updateActivity({ attempt: null });
          return reportConflict(errorMessage(conflictMessages.TRANSIT_BASE_CHANGED, "TRANSIT_BASE_CHANGED"), review);
        }
        throw describeJobFailure(outcome);
      }

      await refreshPublished();
      let record;
      if (request.method !== "delete") {
        const [, changeType, fetchRecord] = publishedCollections[request.collection];
        const id = request.id ?? outcome.changes?.[changeType]?.upserted_ids?.[0];
        if (id == null) throw errorMessage("The publication completed. Reload the network to locate the saved record.");
        try {
          record = await fetchRecord(id);
        } catch {
          throw errorMessage("The change published, but the saved record could not be loaded. Save again to retrieve it.");
        }
      }
      ensureMounted();
      updateActivity({ attempt: null });
      if (review) review.revision = outcome.target_revision_id;
      return { record, staged: true, job: outcome };
    });
  }

  function recoverSubmission() {
    if (task.current) return;
    return exclusive(async () => {
      try {
        const current = await readMode();
        ensureMounted();
        if (current?.enabled !== true) {
          throw errorMessage("Publication must be available before the original submission can be checked.");
        }
        const attempt = activityRef.current.attempt;
        if (!attempt || attempt.jobId) return;
        await accept(attempt);
      } catch (error) {
        if (mounted.current) toast.error(error.response?.data?.message || "Unable to check the submission.");
      }
    });
  }

  function retryPublication() {
    if (task.current) return;
    return exclusive(async () => {
      if (job?.retryable !== true) return;
      try {
        const retried = await retryTransitPublicationJob(job.id);
        ensureMounted();
        client.setQueryData(transitQueryKeys.publicationJob(retried.id), retried);
        updateActivity({ jobId: retried.id });
        void client.invalidateQueries({ queryKey: transitQueryKeys.publication() });
      } catch (error) {
        if (!mounted.current) return;
        toast.error(conflictMessages[error.response?.data?.code] || "Unable to retry this publication.");
        await jobQuery.refetch();
        await modeQuery.refetch();
      }
    });
  }

  const unknown = modeQuery.isError || typeof mode?.enabled !== "boolean";
  const uncertain = Boolean(activity.attempt && !activity.attempt.jobId);
  const paused = mode?.enabled === false && Boolean(activity.attempt);
  const outstanding = isOutstandingPublication(job) || (
    mode?.outstanding_job_id != null
    && (mode.outstanding_job_id !== job?.id || !isTerminalPublication(job))
  );
  return (
    <TransitPublicationContext.Provider value={{
      submit,
      review: () => ({ revision: client.getQueryData(transitQueryKeys.publication())?.active_revision_id }),
      mode,
      job,
      jobError: jobQuery.error,
      unknown,
      loading: modeQuery.isPending,
      busy,
      uncertain,
      outstanding,
      paused,
      recoveredPublication: !busy && job?.state === "published" && activity.attempt?.jobId === job.id,
      writesBlocked: unknown || busy || uncertain || outstanding || paused
        || (mode?.enabled === true && mode.active_revision_id == null),
      canDismissPending: Boolean(activity.waitingId),
      refreshStatus: () => {
        void modeQuery.refetch();
        if (trackedId) void jobQuery.refetch();
      },
      recoverSubmission,
      retryPublication,
    }}>
      {children}
    </TransitPublicationContext.Provider>
  );
}
