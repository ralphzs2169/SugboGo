import { MaterialCommunityIcons } from "@expo/vector-icons";
import type { BottomSheetModal } from "@gorhom/bottom-sheet";
import { useRef } from "react";
import { Pressable, View } from "react-native";

import { theme } from "@/constants/theme";
import AppText from "@/shared/components/AppText";
import { presentBottomSheet } from "@/shared/utils/presentBottomSheet.utils";

import type { ExploreBusinessLandmark } from "../../types/exploreBusiness.types";
import LandmarksSheet from "./LandmarksSheet";

/** Names the most useful landmark in one line, which opens the full list. */
export default function LandmarksNearby({
  landmarks,
}: {
  landmarks?: ExploreBusinessLandmark[];
}) {
  const sheetRef = useRef<BottomSheetModal | null>(null);
  if (!landmarks?.length) return null;

  const ordered = [...landmarks].sort(
    (first, second) =>
      Number(second.is_arrival_point) - Number(first.is_arrival_point),
  );
  const [first, ...others] = ordered;
  // One landmark without directions has nothing more to show.
  const hasMore = others.length > 0 || first.access_directions.trim() !== "";

  return (
    <>
      <Pressable
        accessibilityRole={hasMore ? "button" : undefined}
        accessibilityLabel={
          others.length > 0
            ? `Near ${first.name} and ${others.length} more`
            : `Near ${first.name}`
        }
        accessibilityHint={hasMore ? "Shows the landmarks nearby" : undefined}
        disabled={!hasMore}
        onPress={() => presentBottomSheet(sheetRef)}
        className="min-h-14 cursor-pointer flex-row items-center border-t border-border-primary/60 px-4 active:opacity-70"
      >
        <MaterialCommunityIcons
          name="office-building-outline"
          size={19}
          color={theme.extends.colors.text.secondary}
        />
        <View className="ml-3 min-w-0 flex-1 flex-row items-center">
          <AppText
            numberOfLines={1}
            className="shrink text-sm leading-5 text-text-secondary"
          >
            Near{" "}
            <AppText weight="semibold" className="text-sm text-text-primary">
              {first.name}
            </AppText>
          </AppText>
          {others.length > 0 && (
            <AppText className="ml-1.5 text-sm leading-5 text-text-secondary">
              +{others.length} more
            </AppText>
          )}
        </View>
        {hasMore && (
          <MaterialCommunityIcons
            name="chevron-right"
            size={20}
            color={theme.extends.colors.text.secondary}
          />
        )}
      </Pressable>
      {hasMore && <LandmarksSheet sheetRef={sheetRef} landmarks={ordered} />}
    </>
  );
}
