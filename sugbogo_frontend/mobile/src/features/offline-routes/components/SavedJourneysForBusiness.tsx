import { MaterialCommunityIcons } from "@expo/vector-icons";
import { router } from "expo-router";
import { View } from "react-native";

import { theme } from "@/constants/theme";
import BusinessProfileSection from "@/features/explore/components/business-profile/BusinessProfileSection";
import AppText from "@/shared/components/AppText";
import SafePressable from "@/shared/components/SafePressable";
import useNavigationAction from "@/shared/hooks/useNavigationAction";

import useSavedJourneys from "../hooks/useSavedJourneys";
import { SavedJourneyHeading, savedJourneyStart } from "./SavedJourneyDetail";

/** Links an offline business to the trips to it that are saved on this phone. */
export default function SavedJourneysForBusiness({
  businessId,
}: {
  businessId: number;
}) {
  const navigate = useNavigationAction();
  const { items } = useSavedJourneys();
  const journeys = items.flatMap(({ key, snapshot }) =>
    snapshot?.business.id === businessId ? [{ key, snapshot }] : [],
  );
  if (!journeys.length) return null;

  return (
    <BusinessProfileSection
      title={
        journeys.length === 1 ? "Your Saved Journey" : "Your Saved Journeys"
      }
      icon={
        <MaterialCommunityIcons
          name="bus"
          size={18}
          color={theme.extends.colors.text.secondary}
        />
      }
    >
      <View className="gap-2">
        {journeys.map(({ key, snapshot }) => (
          <SafePressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={`Open saved journey from ${savedJourneyStart(snapshot)}`}
            onPress={() =>
              navigate(() =>
                router.push({
                  pathname: "/offline-routes",
                  params: { journeyKey: key },
                }),
              )
            }
            className="flex-row items-center gap-3 rounded-card border border-border-primary px-4 py-3 active:opacity-70"
          >
            <View className="min-w-0 flex-1 gap-1">
              <SavedJourneyHeading snapshot={snapshot} />
              <AppText
                numberOfLines={1}
                className="text-xs text-text-secondary"
              >
                From {savedJourneyStart(snapshot)}
              </AppText>
            </View>
            <MaterialCommunityIcons
              name="chevron-right"
              size={20}
              color={theme.extends.colors.text.secondary}
              accessible={false}
            />
          </SafePressable>
        ))}
      </View>
    </BusinessProfileSection>
  );
}
