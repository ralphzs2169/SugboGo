import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { theme } from "@/constants/theme";
import AppText from "@/shared/components/AppText";

import type { ExploreBusinessLandmark } from "../../types/exploreBusiness.types";

const PREVIEW_LINES = 3;

/** Shows one landmark's note, shortened only when it is long. */
function LandmarkNote({ name, text }: { name: string; text: string }) {
  const [isTruncated, setIsTruncated] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

  return (
    <>
      <AppText
        selectable
        className="mt-1 text-sm leading-5 text-text-secondary"
        numberOfLines={isTruncated && !isExpanded ? PREVIEW_LINES : undefined}
        onTextLayout={(event) => {
          // Match the access notes' full-layout-first expansion pattern.
          if (
            !isTruncated &&
            event.nativeEvent.lines.length > PREVIEW_LINES
          ) {
            setIsTruncated(true);
          }
        }}
      >
        {text}
      </AppText>
      {isTruncated && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            isExpanded
              ? `Show less of directions from ${name}`
              : `Read more directions from ${name}`
          }
          accessibilityState={{ expanded: isExpanded }}
          onPress={() => setIsExpanded((value) => !value)}
          className="min-h-12 cursor-pointer justify-center self-start active:opacity-70"
        >
          <AppText weight="semibold" className="text-sm text-brand">
            {isExpanded ? "Show less" : "Read more"}
          </AppText>
        </Pressable>
      )}
    </>
  );
}

/** Lists the merchant's landmarks and how to walk to the entrance from each. */
export default function LandmarksNearby({
  landmarks,
}: {
  landmarks?: ExploreBusinessLandmark[];
}) {
  if (!landmarks?.length) return null;

  const ordered = [...landmarks].sort(
    (first, second) =>
      Number(second.is_arrival_point) - Number(first.is_arrival_point),
  );

  return (
    <View className="mt-4">
      <AppText
        accessibilityRole="header"
        weight="semibold"
        className="text-base text-text-primary"
      >
        Landmarks nearby
      </AppText>

      {ordered.map((landmark, index) => {
        const note = landmark.access_directions.trim();
        return (
          <View
            key={`${landmark.name}-${index}`}
            className="mt-3 flex-row items-start"
          >
            <MaterialCommunityIcons
              name="map-marker-outline"
              size={19}
              color={theme.extends.colors.text.secondary}
            />
            <View className="ml-3 min-w-0 flex-1">
              <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
                <AppText
                  weight="medium"
                  className="shrink text-sm leading-5 text-text-primary"
                >
                  {landmark.name}
                </AppText>
                {landmark.is_arrival_point && (
                  <View className="rounded-full bg-brand/10 px-2 py-0.5">
                    <AppText
                      weight="semibold"
                      className="text-[10px] text-brand"
                    >
                      Jeepney arrival
                    </AppText>
                  </View>
                )}
              </View>
              {note ? (
                <LandmarkNote key={note} name={landmark.name} text={note} />
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
