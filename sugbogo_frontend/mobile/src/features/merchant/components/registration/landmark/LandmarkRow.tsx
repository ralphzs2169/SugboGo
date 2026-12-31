import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Pressable, View } from "react-native";

import { theme } from "@/constants/theme";
import { cleanLandmarkNote } from "@/features/merchant/utils/landmarkNote.utils";
import AppText from "@/shared/components/AppText";
import type { BusinessLandmark } from "@/shared/types/BusinessLocation.types";

type LandmarkRowProps = {
  landmark: BusinessLandmark;
  /** Distance from the business pin, such as "120 m away". */
  distance?: string;
  onPress: () => void;
  error?: string;
  disabled?: boolean;
};

/** Returns the short directions status shown beside a landmark's distance. */
function directionsStatus(landmark: BusinessLandmark, error?: string) {
  if (error) return { label: error, tone: "text-text-error" };
  if (cleanLandmarkNote(landmark.access_directions)) {
    return { label: "Directions added", tone: "text-success" };
  }
  return landmark.is_arrival_point
    ? { label: "Directions needed", tone: "text-text-error" }
    : { label: "Add directions", tone: "text-brand" };
}

/**
 * Summarizes one selected landmark in a single row.
 *
 * Its directions, jeepney arrival setting and removal open in a sheet, so the
 * list stays short however many landmarks are selected.
 */
export default function LandmarkRow({
  landmark,
  distance,
  onPress,
  error,
  disabled = false,
}: LandmarkRowProps) {
  const status = directionsStatus(landmark, error);

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={[
        landmark.name,
        landmark.is_arrival_point && "Jeepney arrival",
        distance,
        status.label,
      ]
        .filter(Boolean)
        .join(", ")}
      accessibilityHint="Opens directions and options for this landmark."
      accessibilityState={{ disabled }}
      className="min-h-16 cursor-pointer flex-row items-center px-4 py-3 active:bg-surface-muted"
    >
      <MaterialCommunityIcons
        name={landmark.source === "custom" ? "map-marker-plus" : "map-marker"}
        size={22}
        color={theme.extends.colors.text.secondary}
      />

      {/* Landmark identity and directions status */}
      <View className="ml-3 min-w-0 flex-1">
        <AppText
          weight="semibold"
          className="text-sm text-text-primary"
          numberOfLines={1}
        >
          {landmark.name}
        </AppText>

        {landmark.is_arrival_point && (
          <View className="mt-1 self-start rounded-full bg-brand/10 px-2 py-0.5">
            <AppText weight="semibold" className="text-[10px] text-brand">
              Jeepney arrival
            </AppText>
          </View>
        )}

        <View className="mt-0.5 flex-row flex-wrap items-center">
          {distance && (
            <AppText className="text-xs text-text-secondary">
              {`${distance} · `}
            </AppText>
          )}
          <AppText weight="semibold" className={`text-xs ${status.tone}`}>
            {status.label}
          </AppText>
        </View>
      </View>

      <MaterialCommunityIcons
        name="chevron-right"
        size={20}
        color={theme.extends.colors.text.tertiary}
      />
    </Pressable>
  );
}
