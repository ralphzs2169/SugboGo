import { useState } from "react";
import toast from "react-hot-toast";

import Button from "@/shared/components/Button";
import SelectInput from "@/shared/components/forms/SelectInput";
import Modal from "@/shared/components/modals/Modal";

import { getAdminLimitOptions } from "../utils/adminInvitationUi";

export default function ChangeAdminLimitModal({
  adminLimit,
  onClose,
  onConfirm,
  loading = false,
}) {
  const options = getAdminLimitOptions(adminLimit);
  const [limit, setLimit] = useState(
    options.includes(adminLimit.limit) ? String(adminLimit.limit) : "",
  );

  function handleClose() {
    if (!loading) {
      onClose();
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();

    try {
      await onConfirm(Number(limit));
      toast.success("Admin limit updated.");
      onClose();
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          "Unable to change the Admin limit. Please try again.",
      );
    }
  }

  return (
    <Modal
      isOpen
      onClose={handleClose}
      title="Change Admin Limit"
      description={`Set how many Admins SugboGo can have. The system maximum is ${adminLimit.maximum}.`}
      showCloseButton={!loading}
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <SelectInput
          id="admin-limit"
          name="limit"
          label="Admin limit"
          value={limit}
          onChange={(event) => setLimit(event.target.value)}
          disabled={loading || options.length === 0}
          placeholder={limit ? null : "Select a limit"}
          required
        >
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </SelectInput>
        <p className="text-sm leading-6 text-text-secondary">
          {adminLimit.used} {adminLimit.used === 1 ? "seat is" : "seats are"} in
          use, so the limit cannot go below {adminLimit.minimum}. Invited, active,
          and suspended Admins each use a seat. Super Admins don&apos;t use a
          seat.
        </p>

        <div className="flex justify-end gap-3 border-t border-stroke pt-4">
          <Button variant="secondary" onClick={handleClose} disabled={loading}>
            Cancel
          </Button>
          <Button
            type="submit"
            loading={loading}
            disabled={!limit || Number(limit) === adminLimit.limit}
          >
            Save Limit
          </Button>
        </div>
      </form>
    </Modal>
  );
}
