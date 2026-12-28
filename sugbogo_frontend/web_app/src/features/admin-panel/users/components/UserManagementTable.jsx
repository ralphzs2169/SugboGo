import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, ShieldCheck, UsersRound } from "lucide-react";
import toast from "react-hot-toast";

import DataTable from "@/features/admin-panel/components/data-table/DataTable";
import FilterMenu from "@/features/admin-panel/components/data-table/FilterMenu";
import { useAuthStore } from "@/features/auth/storage/auth.store";
import Button from "@/shared/components/Button";
import useApiErrorNotification from "@/shared/hooks/useApiErrorNotification";

import getUserColumns from "../columns/userColumns";
import {
  USER_ROLE_OPTIONS,
  USER_STATUS_OPTIONS,
} from "../constants/userManagement";
import useAdminLimit from "../hooks/useAdminLimit";
import useUsers from "../hooks/useUsers";
import useResendAdminInvitation from "../hooks/useResendAdminInvitation";
import useUserStatusMutations from "../hooks/useUserStatusMutations";
import useUserTableState from "../hooks/useUserTableState";
import {
  canCreateAdmin,
  getAdminSeatsFullMessage,
  getCreateAdminFeedback,
  getReactivationFeedback,
} from "../utils/adminInvitationUi";
import AdminSeats from "./AdminSeats";
import CancelInvitationModal from "./CancelInvitationModal";
import CreateAdminModal from "./CreateAdminModal";
import ReactivateUserModal from "./ReactivateUserModal";
import RemoveAdminAccessModal from "./RemoveAdminAccessModal";
import SuspendUserModal from "./SuspendUserModal";

export default function UserManagementTable() {
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.user);
  const [isCreateAdminOpen, setIsCreateAdminOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState(null);
  const [activeAction, setActiveAction] = useState(null);

  const tableState = useUserTableState();
  const usersQuery = useUsers(tableState.params);
  const canManageAdmins = canCreateAdmin(currentUser);
  const adminSeats = useAdminLimit({ enabled: canManageAdmins });
  const adminSeatsFullMessage = getAdminSeatsFullMessage(adminSeats.adminLimit);
  const {
    suspend,
    reactivate,
    isSuspending,
    isReactivating,
    suspendError,
    reactivateError,
    removeAccess,
    cancelInvitation,
    isRemovingAccess,
    isCancellingInvitation,
    removeAccessError,
    cancelInvitationError,
  } = useUserStatusMutations();
  const {
    resendInvitation,
    isResending,
    error: resendInvitationError,
  } = useResendAdminInvitation();

  useApiErrorNotification(suspendError, {
    toastId: "admin-user-suspend-error",
    fallbackMessage: "Unable to suspend the user. Please try again.",
  });
  useApiErrorNotification(reactivateError, {
    toastId: "admin-user-reactivate-error",
    fallbackMessage: "Unable to reactivate the user. Please try again.",
  });
  useApiErrorNotification(removeAccessError, {
    toastId: "admin-access-remove-error",
    fallbackMessage: "Unable to remove Admin access. Please try again.",
  });
  useApiErrorNotification(cancelInvitationError, {
    toastId: "admin-invitation-cancel-error",
    fallbackMessage: "Unable to cancel the invitation. Please try again.",
  });
  useApiErrorNotification(resendInvitationError, {
    toastId: "admin-invitation-resend-error",
    fallbackMessage: "Unable to resend the Admin invitation. Please try again.",
  });

  function openAction(action, user) {
    setSelectedUser(user);
    setActiveAction(action);
  }

  function closeAction(force = false) {
    if (
      force ||
      (!isSuspending &&
        !isReactivating &&
        !isRemovingAccess &&
        !isCancellingInvitation)
    ) {
      setSelectedUser(null);
      setActiveAction(null);
    }
  }

  async function handleSuspend(reason) {
    await suspend({
      userId: selectedUser.id,
      reason,
    });
    toast.success("User suspended successfully.");
    closeAction(true);
  }

  async function handleReactivate() {
    const result = await reactivate({
      userId: selectedUser.id,
    });
    showInvitationFeedback(getReactivationFeedback(result));
    closeAction(true);
  }

  async function handleRemoveAccess(removal) {
    await removeAccess({
      userId: selectedUser.id,
      removal,
    });
    toast.success("Admin access removed.");
    closeAction(true);
  }

  async function handleCancelInvitation() {
    await cancelInvitation({
      userId: selectedUser.id,
    });
    toast.success("Admin invitation cancelled.");
    closeAction(true);
  }

  function handleAdminCreated(result) {
    showInvitationFeedback(getCreateAdminFeedback(result));
  }

  function showInvitationFeedback(feedback) {
    if (feedback.kind === "success") {
      toast.success(feedback.message);
      return;
    }

    toast(feedback.message, {
      id: "admin-invitation-delivery-warning",
      duration: 6000,
    });
  }

  async function handleResendInvitation(user) {
    try {
      await resendInvitation(user.id);
      toast.success("Invitation email sent.");
    } catch {
      // The mutation error is formatted by the shared API notification hook.
    }
  }

  const columns = getUserColumns({
    currentUser,
    onViewUser: (user) => navigate(`/admin-panel/users/${user.id}`),
    onSuspendUser: (user) => openAction("suspend", user),
    onReactivateUser: (user) => openAction("reactivate", user),
    onResendInvitation: handleResendInvitation,
    onRemoveAdminAccess: (user) => openAction("remove-access", user),
    onCancelInvitation: (user) => openAction("cancel-invitation", user),
    isResendingInvitation: isResending,
  });

  function renderFilters() {
    return (
      <FilterMenu
        filters={[
          {
            key: "role",
            label: "Role",
            icon: UsersRound,
            options: USER_ROLE_OPTIONS,
            value: tableState.roleFilter,
            onChange: tableState.setRoleFilter,
          },
          {
            key: "status",
            label: "Status",
            icon: ShieldCheck,
            options: USER_STATUS_OPTIONS,
            value: tableState.statusFilter,
            onChange: tableState.setStatusFilter,
          },
        ]}
      />
    );
  }

  function renderHeaderActions() {
    if (!canManageAdmins) {
      return null;
    }

    return (
      <Button
        icon={Plus}
        disabled={Boolean(adminSeatsFullMessage)}
        disabledTooltip={adminSeatsFullMessage}
        onClick={() => setIsCreateAdminOpen(true)}
      >
        Add Admin
      </Button>
    );
  }

  return (
    <>
      {canManageAdmins && <AdminSeats seats={adminSeats} />}

      <DataTable
        data={usersQuery.users}
        columns={columns}
        isLoading={usersQuery.isLoading}
        isFetching={usersQuery.isFetching}
        error={usersQuery.error}
        hasData={usersQuery.hasData}
        loadSection="directory"
        onRetry={usersQuery.refetch}
        pagination={tableState.pagination}
        state={{
          globalFilter: tableState.globalFilter,
          sorting: tableState.sorting,
        }}
        pageCount={usersQuery.pageCount}
        totalItems={usersQuery.totalItems}
        onPaginationChange={tableState.setPagination}
        onGlobalFilterChange={tableState.setGlobalFilter}
        onSortingChange={tableState.setSorting}
        hasActiveFilters={tableState.hasActiveFilters}
        onResetFilters={tableState.handleResetFilters}
        isSearching={tableState.isSearching}
        config={{
          defaultSortLabel: "Newest joined first",
          managementControls: true,
          tableLabel: "All users",
          tableMinWidth: 1100,
          searchPlaceholder: "Search by name or email...",
          emptyState: {
            title: "No users yet",
            description: "Registered SugboGo users will appear here.",
            icon: <UsersRound className="h-10 w-10 text-text-secondary" />,
          },
          noResultsState: {
            title: "No users found",
          },
          errorState: {
            title: "Unable to load users",
            message: "The requested users could not be loaded.",
          },
        }}
        slots={{
          renderFilters,
          renderHeaderActions,
        }}
      />

      <CreateAdminModal
        isOpen={isCreateAdminOpen}
        onClose={() => setIsCreateAdminOpen(false)}
        onCreated={handleAdminCreated}
      />

      <SuspendUserModal
        isOpen={activeAction === "suspend"}
        user={selectedUser}
        onClose={closeAction}
        onConfirm={handleSuspend}
        loading={isSuspending}
      />
      <ReactivateUserModal
        isOpen={activeAction === "reactivate"}
        user={selectedUser}
        onClose={closeAction}
        onConfirm={handleReactivate}
        loading={isReactivating}
      />
      {activeAction === "remove-access" && (
        <RemoveAdminAccessModal
          user={selectedUser}
          onClose={closeAction}
          onConfirm={handleRemoveAccess}
          loading={isRemovingAccess}
        />
      )}
      {activeAction === "cancel-invitation" && (
        <CancelInvitationModal
          user={selectedUser}
          onClose={closeAction}
          onConfirm={handleCancelInvitation}
          loading={isCancellingInvitation}
        />
      )}
    </>
  );
}
