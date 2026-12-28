import { useState } from "react";
import { ShieldCheck } from "lucide-react";

import Button from "@/shared/components/Button";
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
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stroke bg-background p-4"
    >
      <div className="flex min-w-0 items-start gap-3">
        <ShieldCheck
          aria-hidden="true"
          className="mt-0.5 h-5 w-5 shrink-0 text-primary"
          strokeWidth={1.75}
        />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-text-primary">
            Admin seats: {adminLimit.used} of {adminLimit.limit} used
          </p>
          <p className="mt-1 text-xs leading-5 text-text-secondary">
            {fullMessage ?? "Invited, active, and suspended Admins each use a seat."}
          </p>
        </div>
      </div>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => setIsChangeOpen(true)}
      >
        Change limit
      </Button>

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
