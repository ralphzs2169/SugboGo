import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { dashboardQueryKeys } from "../../dashboard/queries/dashboardQueryKeys";
import {
  fetchAdminLimit,
  updateAdminLimit,
} from "../services/userManagementService";
import { userQueryKeys } from "./userQueryKeys";

/** Loads Admin seat usage and lets a Super Admin change the limit. */
export default function useAdminLimit({ enabled = true } = {}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: userQueryKeys.adminLimit(),
    queryFn: fetchAdminLimit,
    enabled,
  });
  const mutation = useMutation({
    mutationFn: updateAdminLimit,
    onSuccess: (adminLimit) => {
      queryClient.setQueryData(userQueryKeys.adminLimit(), adminLimit);

      return queryClient.invalidateQueries({
        queryKey: dashboardQueryKeys.recentDecisions,
        exact: true,
      });
    },
  });

  return {
    adminLimit: query.data ?? null,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
    changeLimit: mutation.mutateAsync,
    isChanging: mutation.isPending,
  };
}
