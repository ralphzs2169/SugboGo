import { useCallback } from "react";
import Toast from "react-native-toast-message";

import { useDeviceConnectivity } from "@/shared/network/deviceConnectivity";

import { useOfflineAccessStore } from "../stores/offlineAccess.store";

/** Checks the saved session again, or says that the phone is still offline. */
export default function useReconnect() {
  const requestReconnect = useOfflineAccessStore(
    (state) => state.requestReconnect,
  );
  return useCallback(() => {
    const isOffline = useDeviceConnectivity.getState().status === "offline";
    Toast.show({
      type: "info",
      text1: isOffline ? "You're still offline" : "Trying to reconnect",
    });
    if (!isOffline) requestReconnect();
  }, [requestReconnect]);
}
