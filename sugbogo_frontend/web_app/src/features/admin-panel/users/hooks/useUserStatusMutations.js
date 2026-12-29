import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  cancelAdminInvitation,
  reactivateUser,
  removeAdminAccess,
  suspendUser,
  verifyUserEmail,
} from "../services/userManagementService";
import { userQueryKeys } from "./userQueryKeys";
import { dashboardQueryKeys } from "../../dashboard/queries/dashboardQueryKeys";

export default function useUserStatusMutations() {
  const queryClient = useQueryClient();

  async function invalidateUserQueries(userId) {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: dashboardQueryKeys.platformOverview,
        exact: true,
      }),
      queryClient.invalidateQueries({
        queryKey: dashboardQueryKeys.recentDecisions,
        exact: true,
      }),
      queryClient.invalidateQueries({
        queryKey: userQueryKeys.lists(),
      }),
      queryClient.invalidateQueries({
        queryKey: userQueryKeys.adminLimit(),
      }),
      queryClient.invalidateQueries({
        queryKey: userQueryKeys.detail(userId),
        exact: true,
      }),
      queryClient.invalidateQueries({
        queryKey: userQueryKeys.historyForUser(userId),
      }),
    ]);
  }

  const suspendMutation = useMutation({
    mutationFn: ({ userId, reason }) => suspendUser(userId, reason),
    onSuccess: (_, { userId }) => invalidateUserQueries(userId),
  });

  const reactivateMutation = useMutation({
    mutationFn: ({ userId }) => reactivateUser(userId),
    onSuccess: (_, { userId }) => invalidateUserQueries(userId),
  });

  const removeAccessMutation = useMutation({
    mutationFn: ({ userId, removal }) => removeAdminAccess(userId, removal),
    onSuccess: (_, { userId }) => invalidateUserQueries(userId),
  });

  const cancelInvitationMutation = useMutation({
    mutationFn: ({ userId }) => cancelAdminInvitation(userId),
    onSuccess: (_, { userId }) => invalidateUserQueries(userId),
  });

  const verifyEmailMutation = useMutation({
    mutationFn: ({ userId, attestation }) => verifyUserEmail(userId, attestation),
    onSuccess: (response, { userId }) => {
      const detailKey = userQueryKeys.detail(userId);
      queryClient.setQueryData(detailKey, (user) => user && ({
        ...user,
        email_verified: response.data.email_verified,
        email_verified_at: response.data.email_verified_at,
        verification_snapshot: undefined,
      }));

      return Promise.all([
        queryClient.invalidateQueries({ queryKey: detailKey, exact: true }),
        queryClient.invalidateQueries({ queryKey: userQueryKeys.historyForUser(userId) }),
      ]);
    },
  });

  return {
    suspend: suspendMutation.mutateAsync,
    reactivate: reactivateMutation.mutateAsync,
    isSuspending: suspendMutation.isPending,
    isReactivating: reactivateMutation.isPending,
    suspendError: suspendMutation.error,
    reactivateError: reactivateMutation.error,
    removeAccess: removeAccessMutation.mutateAsync,
    isRemovingAccess: removeAccessMutation.isPending,
    removeAccessError: removeAccessMutation.error,
    cancelInvitation: cancelInvitationMutation.mutateAsync,
    isCancellingInvitation: cancelInvitationMutation.isPending,
    cancelInvitationError: cancelInvitationMutation.error,
    verifyEmail: verifyEmailMutation.mutateAsync,
    isVerifyingEmail: verifyEmailMutation.isPending,
    verifyEmailError: verifyEmailMutation.error,
  };
}
