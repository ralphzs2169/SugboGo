import { View } from "react-native";

import AppText from "@/shared/components/AppText";
import SnapshotMapMarker from "@/shared/components/map-related/SnapshotMapMarker";
import type { ItineraryCoordinate } from "../../types/experimentalItinerary.types";
import {
  LANDMARK_PIN,
  landmarkLines,
  landmarkNameSpace,
} from "../../utils/journeyMap.utils";
import LandmarkIcon from "./LandmarkIcon";

const LANDMARK_LINE_HEIGHT = 15;
/** Where the white copies behind a name go, which together form its outline. */
const TEXT_OUTLINE = [-1.5, 0, 1.5].flatMap((x) =>
  [-1.5, 0, 1.5].filter((y) => x || y).map((y) => [x, y]),
);

/** Estimate the size of a landmark's name, which is enough to find it a place. */
export function landmarkSize(name: string) {
  const lines = landmarkLines(name);
  return {
    width: 8 + Math.max(...lines.map((line) => line.length)) * 6.6,
    height: 4 + lines.length * LANDMARK_LINE_HEIGHT,
  };
}

/** Point out a landmark that helps people recognize a place. */
export default function LandmarkMarker({
  name,
  location,
  visible = true,
  highlighted = false,
  anchor,
  zIndex,
  onPress,
}: {
  name: string;
  location: ItineraryCoordinate;
  visible?: boolean;
  highlighted?: boolean;
  /** The point of the name that faces the landmark, or null to hide only the name. */
  anchor: { x: number; y: number } | null;
  zIndex: number;
  onPress: () => void;
}) {
  const place = anchor ?? { x: 0.5, y: 1 };
  const space = landmarkNameSpace(place);
  return (
    <>
      <SnapshotMapMarker
        testID="journey-landmark-icon"
        coordinate={location}
        anchor={{ x: 0.5, y: 1 }}
        snapshotKey={`landmark:${highlighted}`}
        tappable={visible}
        onPress={onPress}
        opacity={visible ? 1 : 0}
        zIndex={zIndex}
      >
        <View className="items-center">
          <LandmarkIcon size={LANDMARK_PIN.size} highlighted={highlighted} />
          <View
            className="w-0.5 bg-text-primary"
            style={{ height: LANDMARK_PIN.stand }}
          />
        </View>
      </SnapshotMapMarker>
      <SnapshotMapMarker
        testID="journey-landmark-label"
        coordinate={location}
        anchor={place}
        snapshotKey={`${name}:${place.x}:${place.y}`}
        tappable={false}
        opacity={visible && anchor ? 1 : 0}
        zIndex={zIndex}
      >
        <View
          style={{
            paddingLeft: space.left,
            paddingRight: space.right,
            paddingTop: space.top,
            paddingBottom: space.bottom,
          }}
        >
          <OutlinedName
            name={name}
            align={place.x === 0 ? "left" : place.x === 1 ? "right" : "center"}
          />
        </View>
      </SnapshotMapMarker>
    </>
  );
}
/** Outline text in white, as the map does, so that it reads without a card. */
function OutlinedName({
  name,
  align,
}: {
  name: string;
  align: "left" | "center" | "right";
}) {
  const text = landmarkLines(name).join("\n");
  const style = { lineHeight: LANDMARK_LINE_HEIGHT, textAlign: align };
  return (
    <View className="p-0.5">
      {TEXT_OUTLINE.map(([left, top]) => (
        <AppText
          key={`${left}:${top}`}
          weight="bold"
          className="absolute text-small text-white"
          style={[style, { left: 2 + left, top: 2 + top }]}
          accessibilityElementsHidden
          importantForAccessibility="no"
        >
          {text}
        </AppText>
      ))}
      <AppText
        weight="bold"
        className="text-small text-text-primary"
        style={style}
      >
        {text}
      </AppText>
    </View>
  );
}
