import type { MerchantPlusStatus } from "../types/merchantPlusAnalytics.types";
import { hasPaidMerchantPlus } from "./merchantPlusPayment";

/**
 * - loading: the server has not answered yet
 * - error: the latest check failed, even if an older answer is cached
 * - unverified: the answer is incomplete or contradicts itself
 * - preview: every active merchant has access because enforcement is off
 * - paid: the server confirmed a paid access period
 * - restricted: the server confirmed that this merchant has no access
 */
export type MerchantPlusAccessState =
  | "loading"
  | "error"
  | "unverified"
  | "preview"
  | "paid"
  | "restricted";

/**
 * Decides Merchant Plus access from server evidence and fails closed.
 * This only controls presentation; the backend still protects every report.
 */
export function merchantPlusAccessState({
  status,
  error,
  loading,
}: {
  // Responses are not validated at runtime, so any field may be missing.
  status?: Partial<MerchantPlusStatus> | null;
  error?: unknown;
  loading: boolean;
}): MerchantPlusAccessState {
  if (error) return "error";
  if (loading) return "loading";
  if (!status || typeof status.enforcement_enabled !== "boolean") {
    return "unverified";
  }
  if (status.has_plus_access === true) {
    if (hasPaidMerchantPlus(status)) return "paid";
    return status.access_source === "preview" && !status.enforcement_enabled
      ? "preview"
      : "unverified";
  }
  return status.has_plus_access === false &&
    status.access_source === "none" &&
    status.enforcement_enabled
    ? "restricted"
    : "unverified";
}

/** Only a confirmed preview or paid state may open Merchant Plus reports. */
export function allowsMerchantPlus(state: MerchantPlusAccessState) {
  return state === "preview" || state === "paid";
}

/** An access check without a trustworthy answer, which the merchant can retry. */
export function merchantPlusCheckFailed(state: MerchantPlusAccessState) {
  return state === "error" || state === "unverified";
}
