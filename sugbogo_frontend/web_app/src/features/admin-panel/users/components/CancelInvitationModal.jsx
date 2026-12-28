import { MailX } from "lucide-react";

import Button from "@/shared/components/Button";
import Modal from "@/shared/components/modals/Modal";

export default function CancelInvitationModal({
  user,
  onClose,
  onConfirm,
  loading = false,
}) {
  function handleClose() {
    if (!loading) {
      onClose();
    }
  }

  async function handleConfirm() {
    try {
      await onConfirm();
    } catch {
      // The caller's mutation notification reports the error; keep the dialog open for retry.
    }
  }

  return (
    <Modal
      isOpen
      onClose={handleClose}
      title="Cancel Invitation?"
      description={`Cancel the Admin invitation for ${user.name || user.email}.`}
      showCloseButton={!loading}
    >
      <div className="space-y-5">
        <div className="flex gap-3 rounded-lg border border-stroke bg-surface p-4">
          <MailX
            className="mt-0.5 h-5 w-5 shrink-0 text-red-600"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <p className="text-sm leading-6 text-text-secondary">
            The link in the invitation email will stop working and the Admin
            seat becomes free. The account is kept as disabled, and you can
            restore it later to send a new invitation.
          </p>
        </div>

        <div className="flex justify-end gap-3 border-t border-stroke pt-4">
          <Button variant="secondary" onClick={handleClose} disabled={loading}>
            Keep Invitation
          </Button>
          <Button variant="danger" onClick={handleConfirm} loading={loading}>
            Cancel Invitation
          </Button>
        </div>
      </div>
    </Modal>
  );
}
