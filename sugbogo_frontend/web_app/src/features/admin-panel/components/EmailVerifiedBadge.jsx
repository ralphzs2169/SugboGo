import StatusBadge from "@/shared/components/StatusBadge";

/** Shows whether a merchant proved the business email with a code. */
export default function EmailVerifiedBadge({ verified }) {
  return (
    <StatusBadge variant={verified ? "success" : "warning"}>
      {verified ? "Verified" : "Not verified"}
    </StatusBadge>
  );
}
