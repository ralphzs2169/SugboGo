import SignedInTab from "@/features/offline-routes/components/SignedInTab";
import OfflineTabScreen from "@/features/offline-routes/screens/OfflineTabScreen";
import CommunityScreen from "@/features/community/screens/CommunityScreen";

export default function Community() {
  return (
    <SignedInTab
      offline={<OfflineTabScreen title="Community needs a connection" />}
    >
      <CommunityScreen />
    </SignedInTab>
  );
}
