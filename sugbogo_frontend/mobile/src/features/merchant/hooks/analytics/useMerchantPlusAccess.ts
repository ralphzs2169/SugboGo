import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { useAuthStore } from "@/features/auth/store/auth.store";
import { throwOnApiError } from "@/shared/utils/throwOnApiError";
import { getMerchantPlusStatus } from "../../api/merchantPlusAnalytics.service";
import type { MerchantPlusStatus } from "../../types/merchantPlusAnalytics.types";
import {
  allowsMerchantPlus,
  merchantPlusAccessState,
} from "../../utils/merchantPlusAccessState";
import {
  merchantPlusReportScope,
  merchantPlusStatusKey,
} from "./merchantPlusAnalyticsQueryKeys";

/** Treats an authoritative report denial as a downgrade across all Plus observers. */
export function denyMerchantPlusAccess(client: QueryClient, accountId: number) {
  // A status request started before the denial must not restore stale access later.
  void client.cancelQueries({ queryKey: merchantPlusStatusKey(accountId) });
  client.setQueryData<MerchantPlusStatus>(
    merchantPlusStatusKey(accountId),
    (status) =>
      status
        ? {
            ...status,
            has_plus_access: false,
            effective_tier: "standard",
            access_source: "none",
            // Only an enforcing server can deny a report with PLUS_REQUIRED.
            enforcement_enabled: true,
          }
        : status,
  );
  void client.cancelQueries({ queryKey: merchantPlusReportScope(accountId) });
  client.removeQueries({ queryKey: merchantPlusReportScope(accountId) });
}

/** Shares account-scoped server access, fails closed, and purges revoked report data. */
export default function useMerchantPlusAccess() {
  const accountId = useAuthStore((state) => state.user?.id);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: merchantPlusStatusKey(accountId),
    queryFn: async ({ signal }) =>
      throwOnApiError(await getMerchantPlusStatus(signal)),
    enabled: !!accountId,
    staleTime: 60_000,
    refetchOnMount: "always",
    retry: false,
    networkMode: "always",
  });
  const state = merchantPlusAccessState({
    status: query.data,
    error: query.error,
    loading: !accountId || query.isPending,
  });
  const allowed = allowsMerchantPlus(state);

  useEffect(() => {
    if (accountId && !allowed) {
      void client.cancelQueries({
        queryKey: merchantPlusReportScope(accountId),
      });
      client.removeQueries({ queryKey: merchantPlusReportScope(accountId) });
    }
  }, [accountId, allowed, client]);

  return {
    accountId,
    allowed,
    status: query.data,
    state,
    error: query.error,
    isFetching: query.isFetching,
    refetch: query.refetch,
  };
}

export type MerchantPlusAccess = ReturnType<typeof useMerchantPlusAccess>;
