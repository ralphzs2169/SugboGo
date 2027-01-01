import type { ReactNode } from "react";

import { useAuthStore } from "@/features/auth/store/auth.store";

import {
  isRecentExploreCurrent,
  useOfflineAccessStore,
} from "../stores/offlineAccess.store";

/** Mounts a tab only for a verified session, and its offline page while the session waits for one. */
export default function SignedInTab({
  children,
  offline,
}: {
  children: ReactNode;
  offline: ReactNode;
}) {
  const authenticated = useAuthStore((state) => state.isAuthenticated);
  const sessionSuspended = useOfflineAccessStore(
    (state) => state.sessionSuspended,
  );
  const grant = useOfflineAccessStore((state) => state.recentExplore);

  if (authenticated) return children;
  return sessionSuspended || (grant && isRecentExploreCurrent(grant))
    ? offline
    : null;
}
