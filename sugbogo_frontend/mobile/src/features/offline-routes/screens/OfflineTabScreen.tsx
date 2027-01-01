import { router } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";

import ErrorState from "@/shared/components/ErrorState";
import { useTabBarSpacing } from "@/shared/hooks/useTabBarSpacing";
import useNavigationAction from "@/shared/hooks/useNavigationAction";

import useReconnect from "../hooks/useReconnect";
import { useOfflineAccessStore } from "../stores/offlineAccess.store";

/** Explains a tab that needs a connection, and offers what still works. */
export default function OfflineTabScreen({ title }: { title: string }) {
  const navigate = useNavigationAction();
  const reconnect = useReconnect();
  const bottomSpacing = useTabBarSpacing(0);
  const hasDownloads = useOfflineAccessStore((state) => state.ownerId !== null);

  return (
    <SafeAreaView
      edges={["top", "left", "right"]}
      className="flex-1 bg-surface"
      style={{ paddingBottom: bottomSpacing }}
    >
      <ErrorState
        size="small"
        title={title}
        description={
          hasDownloads
            ? "Your saved places and journeys still work."
            : "You can still browse the places in Explore."
        }
        primaryActionTitle="Try again"
        onPrimaryAction={reconnect}
        secondaryActionTitle={hasDownloads ? "Open downloads" : undefined}
        secondaryActionVariant="soft"
        onSecondaryAction={() =>
          navigate(() => router.push("/offline-storage"))
        }
      />
    </SafeAreaView>
  );
}
