import SignedInTab from "@/features/offline-routes/components/SignedInTab";
import OfflineProfileScreen from "@/features/profile/screens/OfflineProfileScreen";
import ProfileScreen from "@/features/profile/screens/ProfileScreen";

export default function Profile() {
  return (
    <SignedInTab offline={<OfflineProfileScreen />}>
      <ProfileScreen />
    </SignedInTab>
  );
}
