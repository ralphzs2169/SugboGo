import SignedInTab from "@/features/offline-routes/components/SignedInTab";
import OfflineTabScreen from "@/features/offline-routes/screens/OfflineTabScreen";
import MapScreen from "@/features/map/screens/MapScreen";

export default function Map() {
  return (
    <SignedInTab
      offline={<OfflineTabScreen title="The map needs a connection" />}
    >
      <MapScreen />
    </SignedInTab>
  );
}
