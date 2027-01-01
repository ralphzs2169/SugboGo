import { useState } from "react";
import { Pressable, View } from "react-native";

import AppText from "@/shared/components/AppText";
import type { ArrivalLandmark } from "../../types/directJourney.types";

const PREVIEW_LINES = 2;
/** A first line such as "Walking directions:" only repeats the label above the text. */
const REPEATED_LABEL = /^(walking\s+)?directions?\s*:?$/i;

/** Keep the merchant's own lines, without blank ones or a repeated label. */
function directionLines(directions?: string | null) {
  const lines = (directions ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 1 && REPEATED_LABEL.test(lines[0])
    ? lines.slice(1)
    : lines;
}

/** Shows the merchant's directions from the arrival landmark, online and offline. */
export default function ArrivalLandmarkGuidance({
  landmark,
}: {
  landmark?: ArrivalLandmark | null;
}) {
  const lines = directionLines(landmark?.access_directions);
  if (!landmark || !lines.length) return null;

  // Other directions start closed again and are measured again.
  return (
    <Directions key={lines.join("\n")} from={landmark.name} lines={lines} />
  );
}

/** Previews long directions, so that they do not outweigh the steps of the trip. */
function Directions({ from, lines }: { from: string; lines: string[] }) {
  const [isLong, setIsLong] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const isPreview = isLong && !isExpanded;

  return (
    <View>
      <AppText
        weight="semibold"
        className="text-xs leading-5 text-text-primary"
      >
        Directions from the merchant
      </AppText>
      {!isPreview && (
        <AppText className="text-xs leading-5 text-text-secondary">
          From {from}
        </AppText>
      )}
      {isExpanded ? (
        <View className="mt-1 gap-1">
          {lines.map((line, index) => (
            <AppText
              key={index}
              selectable
              className="text-xs leading-5 text-text-secondary"
            >
              {line}
            </AppText>
          ))}
        </View>
      ) : (
        <AppText
          selectable
          className="text-xs leading-5 text-text-secondary"
          numberOfLines={isLong ? PREVIEW_LINES : undefined}
          onTextLayout={(event) => {
            // The full text is measured once, before it is shortened.
            if (event.nativeEvent.lines.length > PREVIEW_LINES) setIsLong(true);
          }}
        >
          {lines.join("\n")}
        </AppText>
      )}
      {isLong && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            isExpanded
              ? "Show less of the merchant's directions"
              : "Read more of the merchant's directions"
          }
          accessibilityState={{ expanded: isExpanded }}
          hitSlop={{ left: 8, right: 12 }}
          onPress={() => setIsExpanded((current) => !current)}
          // The padding makes a 44 px tap area without adding space around the text.
          className="-mb-3 -mt-2 cursor-pointer self-start py-3 active:opacity-70"
        >
          <AppText weight="bold" className="text-xs leading-5 text-brand">
            {isExpanded ? "Show less" : "Read more"}
          </AppText>
        </Pressable>
      )}
    </View>
  );
}
