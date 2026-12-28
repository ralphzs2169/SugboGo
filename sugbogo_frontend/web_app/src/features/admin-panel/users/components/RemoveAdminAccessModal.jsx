import { useState } from "react";
import { AlertTriangle } from "lucide-react";

import Button from "@/shared/components/Button";
import SelectInput from "@/shared/components/forms/SelectInput";
import TextArea from "@/shared/components/forms/TextArea";
import Modal from "@/shared/components/modals/Modal";

import { ADMIN_REMOVAL_REASONS } from "../constants/userManagement";

export default function RemoveAdminAccessModal({
  user,
  onClose,
  onConfirm,
  loading = false,
}) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const noteRequired = reason === "other";

  function handleClose() {
    if (!loading) {
      onClose();
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();

    try {
      await onConfirm({ reason, note: note.trim() });
    } catch {
      // The caller's mutation notification reports the error; retain the form for retry.
    }
  }

  return (
    <Modal
      isOpen
      onClose={handleClose}
      title="Remove Admin Access?"
      description={`Use this when ${user.name || user.email} is leaving the Admin team.`}
      showCloseButton={!loading}
      scrollable
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="flex gap-3 rounded-lg border border-stroke bg-surface p-4">
          <AlertTriangle
            className="mt-0.5 h-5 w-5 shrink-0 text-red-600"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <ul className="list-disc space-y-1 pl-4 text-sm leading-6 text-text-secondary">
            <li>They are signed out and their password stops working.</li>
            <li>Their Admin seat becomes free.</li>
            <li>Their account and past actions stay on record.</li>
            <li>They need a new invitation if they come back.</li>
          </ul>
        </div>

        <SelectInput
          id="admin-removal-reason"
          name="reason"
          label="Reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Select a reason"
          disabled={loading}
          required
        >
          {ADMIN_REMOVAL_REASONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectInput>

        <TextArea
          id="admin-removal-note"
          name="note"
          label={noteRequired ? "Note" : "Note (optional)"}
          placeholder="Add details for the Activity Log."
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={1000}
          rows={3}
          disabled={loading}
          required={noteRequired}
        />

        <div className="flex justify-end gap-3 border-t border-stroke pt-4">
          <Button variant="secondary" onClick={handleClose} disabled={loading}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="danger"
            loading={loading}
            disabled={!reason || (noteRequired && !note.trim())}
          >
            Remove Admin Access
          </Button>
        </div>
      </form>
    </Modal>
  );
}
