import { useState } from "react";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { View } from "react-native";
import AppText from "@/shared/components/AppText";
import SafePressable from "@/shared/components/SafePressable";
import { theme } from "@/constants/theme";
import { openGoogleMapsWalkingDirections } from "../../services/googleMapsHandoff.service";
import type {
  ItineraryCoordinate,
  ItineraryWalkingSuggestion,
} from "../../types/experimentalItinerary.types";
import {
  formatJourneyDistance,
  formatTripTime,
} from "../../utils/directJourney.utils";
import { walkingMeters } from "../../utils/walkingPath.utils";

/** Offer a short trip on foot beside the jeepney options, on our map when we know its path. */
export default function WalkingSuggestionCard({
  walking,
  origin,
  destination,
  onOpenMap,
}: {
  walking: ItineraryWalkingSuggestion;
  origin: ItineraryCoordinate;
  destination: ItineraryCoordinate;
  /** Shows the measured path. Without one, the card opens Google Maps. */
  onOpenMap?: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function openDirections() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    const result = await openGoogleMapsWalkingDirections(origin, destination);
    setFailed(result !== "opened");
    setPending(false);
  }

  return (
    <SafePressable
      testID="walking-suggestion"
      accessibilityRole="button"
      accessibilityLabel={`Walk there, about ${formatTripTime(walking.estimated_minutes)}. ${onOpenMap ? "Show the walk on the map" : "Open walking directions in Google Maps"}`}
      accessibilityState={{ busy: pending }}
      onPress={onOpenMap ?? openDirections}
      className="mb-3 cursor-pointer rounded-3xl border border-border-primary bg-white p-4 active:bg-surface-secondary"
    >
      <View className="flex-row items-center gap-2">
        <MaterialCommunityIcons
          name="walk"
          size={22}
          color={theme.extends.colors.brand}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
        <AppText weight="bold" className="flex-1 text-base">
          Walk there
        </AppText>
        <AppText weight="bold" className="text-sm">
          About {formatTripTime(walking.estimated_minutes)}
        </AppText>
      </View>
      <AppText className="mt-3 text-xs text-text-secondary">
        ~{formatJourneyDistance(walkingMeters(walking))} walk
      </AppText>
      {/* Like the jeepney cards, a card that opens our map needs no link. */}
      {!onOpenMap && (
        <AppText weight="bold" className="mt-2 text-xs text-brand">
          Directions in Google Maps
        </AppText>
      )}
      {failed && (
        <AppText
          accessibilityLiveRegion="polite"
          className="mt-2 text-xs text-text-error"
        >
          Could not open Google Maps. Try again.
        </AppText>
      )}
    </SafePressable>
  );
}
