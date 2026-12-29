import { Redirect, Stack, useLocalSearchParams } from "expo-router";
import { experimentalItinerariesEnabled } from "@/features/explore/constants/experimentalItinerary.constants";
import WalkingJourneyScreen from "@/features/explore/screens/WalkingJourneyScreen";
/** Keep the walking map behind the existing native feature guard. */
export default function WalkingJourneyRoute() {
  const { businessId } = useLocalSearchParams<{ businessId: string }>();
  const id = Number(businessId);
  if (!experimentalItinerariesEnabled() || !Number.isSafeInteger(id) || id < 1)
    return <Redirect href="/" />;
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <WalkingJourneyScreen businessId={id} />
    </>
  );
}
