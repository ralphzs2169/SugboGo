import { MaterialCommunityIcons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Pressable, View } from "react-native";
import AppText from "@/shared/components/AppText";
import { theme } from "@/constants/theme";
import type { ItinerarySearchResult } from "../../types/experimentalItinerary.types";

export const RIDE_COLORS = [theme.extends.colors.brand, "#2693FF", "#15803D"];
export const WALK_COLOR = "#6B7280";
/** Keep route-leg identity consistent across compact badges and journey connectors. */
export function RouteBadge({
  code,
  index,
  compact = false,
}: {
  code: string;
  index: number;
  compact?: boolean;
}) {
  return (
    <View
      style={{ backgroundColor: RIDE_COLORS[index] }}
      className={
        compact
          ? "flex-row items-center gap-1 rounded-md px-2 py-1"
          : "flex-row items-center gap-1 rounded-xl px-3 py-2"
      }
    >
      <MaterialCommunityIcons
        name="bus"
        size={compact ? 12 : 14}
        color="#FFFFFF"
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <AppText
        weight="extrabold"
        className={compact ? "text-xs text-white" : "text-sm text-white"}
      >
        {code}
      </AppText>
    </View>
  );
}
/** Mark a trip on foot where a jeepney trip shows its routes, in the color of walks on the map. */
export function WalkBadge() {
  return (
    <View
      style={{ backgroundColor: WALK_COLOR }}
      className="flex-row items-center gap-1 rounded-md px-2 py-1"
    >
      <MaterialCommunityIcons
        name="walk"
        size={12}
        color="#FFFFFF"
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <AppText weight="extrabold" className="text-xs text-white">
        Walk
      </AppText>
    </View>
  );
}
/** Use the existing screen back action with a centered, restrained title. */
export function JourneyHeader({ title }: { title: string }) {
  return (
    <View className="h-14 flex-row items-center px-3">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Go back"
        onPress={() => router.back()}
        className="h-12 w-12 cursor-pointer items-center justify-center"
      >
        <MaterialCommunityIcons
          name="chevron-left"
          size={28}
          color={theme.extends.colors.text.primary}
        />
      </Pressable>
      <AppText weight="bold" className="flex-1 text-center text-lg">
        {title}
      </AppText>
      <View className="w-12" />
    </View>
  );
}
/** Describe incomplete alternatives without exposing graph identifiers or work counters. */
export function ItineraryCoverageNotice({
  result,
}: {
  result: ItinerarySearchResult;
}) {
  const c = result.coverage;
  const partial =
    result.max_transfers > 0 && (c.variants_outside_graph?.length ?? 0) > 0;
  const incomplete = Boolean(
    partial || c.incomplete_reason || c.alternatives_unchecked,
  );
  // A partial search is normal, so say only what it means for the passenger.
  return incomplete ? (
    <AppText
      testID="itinerary-search-coverage"
      className="text-center text-xs leading-5 text-text-secondary"
      accessibilityLiveRegion="polite"
    >
      Other jeepney routes may also be available.
    </AppText>
  ) : null;
}
