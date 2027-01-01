import type { ReactNode } from "react";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Pressable, View, type LayoutChangeEvent } from "react-native";
import AppText from "@/shared/components/AppText";
import { theme } from "@/constants/theme";
import { RouteBadge } from "./ItineraryPresentation";
import {
  formatJourneyDistance,
  formatTransferCount,
  formatTripTime,
} from "../../utils/directJourney.utils";
import type { totalsWithPaths } from "../../utils/walkingPath.utils";
import type { ItineraryDetail } from "../../types/experimentalItinerary.types";

/** Summarize the trip and open or close its steps with one full-width control. */
export default function JourneySheetSummary({
  detail,
  totals,
  expanded,
  onToggle,
  onLayout,
  action,
}: {
  detail: ItineraryDetail;
  totals: ReturnType<typeof totalsWithPaths>;
  expanded: boolean;
  onToggle: () => void;
  onLayout?: (event: LayoutChangeEvent) => void;
  /** Kept beside the summary, because a button inside another is hard to reach. */
  action?: ReactNode;
}) {
  const { transfer_count, ride_legs } = detail;
  const ride = `${formatJourneyDistance(totals.ride_distance_meters)} ride`;
  const title = totals.estimated_minutes
    ? `About ${formatTripTime(totals.estimated_minutes)}`
    : ride;
  const facts = [
    formatTransferCount(transfer_count),
    ...(totals.estimated_minutes ? [ride] : []),
    `~${formatJourneyDistance(totals.walking_distance_meters)} walk`,
  ].join(" · ");
  const timeNote = totals.estimated_minutes
    ? "Estimated time without traffic"
    : null;
  const routes = ride_legs.map((leg) => leg.route_code).join(" then ");

  const badges = (
    <View className="flex-row flex-wrap items-center gap-1">
      {ride_legs.map((leg, index) => (
        <View key={leg.variant_id} className="flex-row items-center gap-1">
          {index > 0 && (
            <AppText className="text-xs text-text-secondary">→</AppText>
          )}
          <RouteBadge code={leg.route_code} index={index} compact />
        </View>
      ))}
    </View>
  );

  return (
    <View
      onLayout={onLayout}
      className="flex-row items-center border-b border-border-primary px-5 pb-3"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${timeNote ? `${timeNote}. ` : ""}${routes}. ${facts}. ${expanded ? "Hide" : "Show"} journey steps`}
        accessibilityState={{ expanded }}
        onPress={onToggle}
        className="min-w-0 flex-1 cursor-pointer"
      >
        <View className="flex-row items-center justify-between gap-3">
          <AppText
            weight="bold"
            className={expanded ? "text-base" : "min-w-0 flex-1 text-base"}
          >
            {title}
          </AppText>
          {/* One row leaves more of the open sheet for the steps. */}
          {expanded && <View className="min-w-0 flex-1">{badges}</View>}
        </View>
        {timeNote && !expanded && (
          <AppText className="text-xs text-text-secondary">{timeNote}</AppText>
        )}
        {!expanded && <View className="mt-2">{badges}</View>}
        <AppText
          className={`${expanded ? "mt-1" : "mt-2"} text-xs text-text-secondary`}
        >
          {facts}
        </AppText>
      </Pressable>
      {action}
      {/* The summary already says this to screen readers. */}
      <Pressable
        onPress={onToggle}
        // Stays off the action beside it.
        hitSlop={{ top: 12, bottom: 12, right: 12 }}
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="cursor-pointer"
      >
        <MaterialCommunityIcons
          name={expanded ? "chevron-down" : "chevron-up"}
          size={24}
          color={theme.extends.colors.text.secondary}
        />
      </Pressable>
    </View>
  );
}
