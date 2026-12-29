import { useState } from "react";

import DataErrorState from "@/shared/components/errors/DataErrorState";

import InfoTooltip from "../../components/InfoTooltip";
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
      className="-mt-2 mb-3 text-xs leading-5 text-text-secondary"
    >
      <div className="flex flex-wrap items-center gap-x-1">
        <span>
          Admin seats: {adminLimit.used} of {adminLimit.limit}
        </span>
        <InfoTooltip
          title="Admin seats"
          text="Invited, active, and suspended Admins each use a seat. Super Admins don't use a seat."
          size="sm"
        />
        <span aria-hidden="true">·</span>
        <button
          type="button"
          onClick={() => setIsChangeOpen(true)}
          className="cursor-pointer rounded font-medium text-text-primary hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-info"
        >
          Change limit
        </button>
      </div>
      {fullMessage && <p>{fullMessage}</p>}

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
