/** Trims an address and lower-cases its domain, matching the server. */
export function normalizeBusinessEmail(email: string) {
  const trimmed = email.trim();
  const at = trimmed.lastIndexOf("@");
  return at < 0
    ? trimmed
    : trimmed.slice(0, at) + trimmed.slice(at).toLowerCase();
}

/** Tells whether the typed address is the one that was verified. */
export function isBusinessEmailVerified(
  email: string,
  verifiedEmail: string | null,
) {
  return (
    Boolean(email.trim() && verifiedEmail) &&
    normalizeBusinessEmail(email) === normalizeBusinessEmail(verifiedEmail!)
  );
}
