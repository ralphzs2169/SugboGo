import { useState } from "react";

import DataErrorState from "@/shared/components/errors/DataErrorState";

import { getAdminSeatsFullMessage } from "../utils/adminInvitationUi";
import ChangeAdminLimitModal from "./ChangeAdminLimitModal";

/** Shows a Super Admin how many Admin seats are used and where to change the limit. */
export default function AdminSeats({ seats }) {
  const [isChangeOpen, setIsChangeOpen] = useState(false);
  const { adminLimit, error, isFetching, refetch } = seats;

  if (!adminLimit) {
    return error ? (
      <div className="mb-4">
        <DataErrorState
          compact
          framed
          title="Unable to load Admin seats"
          onRetry={() => refetch()}
          retrying={isFetching}
          retryLabel="Retry Admin seats"
        />
      </div>
    ) : null;
  }

  const fullMessage = getAdminSeatsFullMessage(adminLimit);

  return (
    <section
      aria-label="Admin seats"
      className="mb-3 text-sm text-text-secondary sm:text-right"
    >
      <p>
        Admin seats: {adminLimit.used} of {adminLimit.limit}
        <span aria-hidden="true"> · </span>
        <button
          type="button"
          onClick={() => setIsChangeOpen(true)}
          className="cursor-pointer rounded font-medium text-text-primary hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-info"
        >
          Change limit
        </button>
      </p>
      {fullMessage && <p className="mt-1 text-xs leading-5">{fullMessage}</p>}

      {isChangeOpen && (
        <ChangeAdminLimitModal
          adminLimit={adminLimit}
          onClose={() => setIsChangeOpen(false)}
          onConfirm={seats.changeLimit}
          loading={seats.isChanging}
        />
      )}
    </section>
  );
}
