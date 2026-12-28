import { useState } from "react";
import { MailX, Send, ShieldAlert, UserCheck, UserMinus, UserX } from "lucide-react";
import toast from "react-hot-toast";

import Button from "@/shared/components/Button";
import useApiErrorNotification from "@/shared/hooks/useApiErrorNotification";
import { useAuthStore } from "@/features/auth/storage/auth.store";

import { canManageUserStatus } from "../../constants/userManagement";
import useUserStatusMutations from "../../hooks/useUserStatusMutations";
import useResendAdminInvitation from "../../hooks/useResendAdminInvitation";
import {
  canCancelAdminInvitation,
  canRemoveAdminAccess,
  canResendAdminInvitation,
  getReactivationFeedback,
  isDisabledAdmin,
} from "../../utils/adminInvitationUi";
import CancelInvitationModal from "../CancelInvitationModal";
import ReactivateUserModal from "../ReactivateUserModal";
import RemoveAdminAccessModal from "../RemoveAdminAccessModal";
import SuspendUserModal from "../SuspendUserModal";
import VerifyUserEmailModal from "../VerifyUserEmailModal";
import UserDetailHeading from "./UserDetailHeading";

const ACCOUNT_ACTION_ROW = "flex flex-wrap items-center justify-between gap-3";
const ACCOUNT_ACTION_COPY = "min-w-0 grow basis-44";

function getUnavailableMessage(currentUser, user) {
  if (String(currentUser?.id) === String(user.id)) {
    return "You cannot change the status of your own account.";
  }

  if (!["active", "suspended", "disabled"].includes(user.status)) {
    return "This account state cannot be changed through the suspension workflow.";
  }

  return "Your role does not permit changing this user's account status.";
}

export default function UserAccountActions({ user }) {
  const currentUser = useAuthStore((state) => state.user);
  const [activeAction, setActiveAction] = useState(null);
  const [verificationTarget, setVerificationTarget] = useState(null);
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
    verifyEmail,
    isVerifyingEmail,
    verifyEmailError,
  } = useUserStatusMutations();
  const {
    resendInvitation,
    isResending,
    error: resendError,
  } = useResendAdminInvitation();

  useApiErrorNotification(suspendError, {
    toastId: `admin-user-${user.id}-suspend-error`,
    fallbackMessage: "Unable to suspend the user. Please try again.",
  });
  useApiErrorNotification(reactivateError, {
    toastId: `admin-user-${user.id}-reactivate-error`,
    fallbackMessage: "Unable to reactivate the user. Please try again.",
  });
  useApiErrorNotification(removeAccessError, {
    toastId: `admin-user-${user.id}-remove-access-error`,
    fallbackMessage: "Unable to remove Admin access. Please try again.",
  });
  useApiErrorNotification(cancelInvitationError, {
    toastId: `admin-user-${user.id}-cancel-invitation-error`,
    fallbackMessage: "Unable to cancel the invitation. Please try again.",
  });
  useApiErrorNotification(resendError, {
    toastId: `admin-user-${user.id}-invitation-error`,
    fallbackMessage: "Unable to resend the Admin invitation. Please try again.",
  });
  useApiErrorNotification(verifyEmailError, {
    toastId: `admin-user-${user.id}-verify-email-error`,
    fallbackMessage: "Unable to verify this email. Please try again.",
  });

  const canManage = canManageUserStatus(currentUser, user);
  const canRemoveAccess = canRemoveAdminAccess(currentUser, user);
  const canCancelInvitation = canCancelAdminInvitation(currentUser, user);
  const restoresAdmin = isDisabledAdmin(user);
  const canVerifyEmail =
    currentUser?.role === "super_admin" &&
    user.status === "active" &&
    ["explorer", "merchant"].includes(user.role) &&
    user.email_verified === false &&
    Boolean(user.verification_snapshot);

  function closeAction(force = false) {
    if (
      force ||
      (!isSuspending &&
        !isReactivating &&
        !isRemovingAccess &&
        !isCancellingInvitation)
    ) {
      setActiveAction(null);
    }
  }

  async function handleSuspend(reason) {
    await suspend({ userId: user.id, reason });
    toast.success("User suspended successfully.");
    closeAction(true);
  }

  async function handleReactivate() {
    const result = await reactivate({ userId: user.id });
    const feedback = getReactivationFeedback(result);
    if (feedback.kind === "success") {
      toast.success(feedback.message);
    } else {
      toast(feedback.message, { duration: 6000 });
    }
    closeAction(true);
  }

  async function handleRemoveAccess(removal) {
    await removeAccess({ userId: user.id, removal });
    toast.success("Admin access removed.");
    closeAction(true);
  }

  async function handleCancelInvitation() {
    await cancelInvitation({ userId: user.id });
    toast.success("Admin invitation cancelled.");
    closeAction(true);
  }

  async function handleResendInvitation() {
    try {
      await resendInvitation(user.id);
      toast.success("Invitation email sent.");
    } catch {
      // The mutation notification reports delivery failures and allows retry.
    }
  }

  async function handleVerifyEmail(attestation) {
    await verifyEmail({ userId: verificationTarget.id, attestation });
    setVerificationTarget(null);
    toast.success("Email verified successfully.");
  }

  return (
    <>
      <section
        aria-label="Account actions"
        className="min-w-0 rounded-xl border border-stroke bg-background p-4 sm:p-5"
      >
      <UserDetailHeading icon={ShieldAlert} title="Account Actions" />

      {canVerifyEmail && (
        <div className={`${ACCOUNT_ACTION_ROW} mb-4 border-b border-stroke pb-4`}>
          <div className={ACCOUNT_ACTION_COPY}>
            <h3 className="text-sm font-semibold text-text-primary">
              Verify email address
            </h3>
            <p className="mt-1 text-xs leading-5 text-text-secondary">
              Confirm email ownership and account control before verifying.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            className="ml-auto shrink-0"
            onClick={() => setVerificationTarget(user)}
          >
            Mark as Verified
          </Button>
        </div>
      )}
      <div>
        {canResendAdminInvitation(currentUser, user) ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-text-primary">
                Complete Admin account setup
              </h3>
              <p className="mt-1 text-xs leading-5 text-text-secondary">
                Resend the account setup email.
              </p>
            </div>
            <Button size="sm" icon={Send} loading={isResending} onClick={handleResendInvitation}>
              {isResending ? "Sending Invitation..." : "Resend Invitation"}
            </Button>
          </div>
        ) : canManage && user.status === "active" ? (
          <div className={ACCOUNT_ACTION_ROW}>
            <div className={ACCOUNT_ACTION_COPY}>
              <h3 className="text-sm font-semibold text-text-primary">
                Suspend account
              </h3>
              <p className="mt-1 text-xs leading-5 text-text-secondary">
                {user.role === "admin"
                  ? "Pause access for a temporary case."
                  : "Restrict this user's access."}
              </p>
            </div>
            <Button
              variant="danger"
              size="sm"
              icon={UserX}
              className="ml-auto shrink-0"
              onClick={() => setActiveAction("suspend")}
            >
              Suspend User
            </Button>
          </div>
        ) : canManage && ["suspended", "disabled"].includes(user.status) ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-text-primary">
                Restore account access
              </h3>
              <p className="mt-1 text-xs leading-5 text-text-secondary">
                {restoresAdmin
                  ? "Send a new invitation to set up access again."
                  : "Allow this user to sign in again."}
              </p>
            </div>
            <Button
              variant="success"
              size="sm"
              icon={UserCheck}
              onClick={() => setActiveAction("reactivate")}
            >
              {restoresAdmin ? "Restore Admin" : "Reactivate User"}
            </Button>
          </div>
        ) : canCancelInvitation ? null : (
          <div className="flex gap-3">
            <ShieldAlert
              className="mt-0.5 h-5 w-5 shrink-0 text-text-secondary"
              aria-hidden="true"
            />
            <div>
              <h3 className="text-sm font-semibold text-text-primary">
                No account actions available
              </h3>
              <p className="mt-1 text-sm leading-6 text-text-secondary">
                {getUnavailableMessage(currentUser, user)}
              </p>
            </div>
          </div>
        )}
      </div>

      {canCancelInvitation && (
        <div className={`${ACCOUNT_ACTION_ROW} mt-4 border-t border-stroke pt-4`}>
          <div className={ACCOUNT_ACTION_COPY}>
            <h3 className="text-sm font-semibold text-text-primary">
              Cancel invitation
            </h3>
            <p className="mt-1 text-xs leading-5 text-text-secondary">
              Stop the setup link and free the seat.
            </p>
          </div>
          <Button
            variant="danger-outline"
            size="sm"
            icon={MailX}
            className="ml-auto shrink-0"
            onClick={() => setActiveAction("cancel-invitation")}
          >
            Cancel Invitation
          </Button>
        </div>
      )}
      {canRemoveAccess && (
        <div className={`${ACCOUNT_ACTION_ROW} mt-4 border-t border-stroke pt-4`}>
          <div className={ACCOUNT_ACTION_COPY}>
            <h3 className="text-sm font-semibold text-text-primary">
              Remove Admin access
            </h3>
            <p className="mt-1 text-xs leading-5 text-text-secondary">
              Use when this Admin leaves the team.
            </p>
          </div>
          <Button
            variant="danger-outline"
            size="sm"
            icon={UserMinus}
            className="ml-auto shrink-0"
            onClick={() => setActiveAction("remove-access")}
          >
            Remove Admin Access
          </Button>
        </div>
      )}
      </section>

      <SuspendUserModal
        isOpen={activeAction === "suspend"}
        user={user}
        onClose={closeAction}
        onConfirm={handleSuspend}
        loading={isSuspending}
      />
      <ReactivateUserModal
        isOpen={activeAction === "reactivate"}
        user={user}
        onClose={closeAction}
        onConfirm={handleReactivate}
        loading={isReactivating}
      />
      {activeAction === "remove-access" && (
        <RemoveAdminAccessModal
          user={user}
          onClose={closeAction}
          onConfirm={handleRemoveAccess}
          loading={isRemovingAccess}
        />
      )}
      {activeAction === "cancel-invitation" && (
        <CancelInvitationModal
          user={user}
          onClose={closeAction}
          onConfirm={handleCancelInvitation}
          loading={isCancellingInvitation}
        />
      )}
      {verificationTarget && currentUser?.role === "super_admin" && (
        <VerifyUserEmailModal
          user={verificationTarget}
          onClose={() => setVerificationTarget(null)}
          onConfirm={handleVerifyEmail}
          loading={isVerifyingEmail}
        />
      )}
    </>
  );
}
