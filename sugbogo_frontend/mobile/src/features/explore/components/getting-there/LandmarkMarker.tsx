import { View } from "react-native";

import AppText from "@/shared/components/AppText";
import SnapshotMapMarker from "@/shared/components/map-related/SnapshotMapMarker";
import type { ItineraryCoordinate } from "../../types/experimentalItinerary.types";
import {
  LANDMARK_PIN,
  landmarkLines,
  landmarkNameSpace,
  PASSING_PIN,
} from "../../utils/journeyMap.utils";
import LandmarkIcon from "./LandmarkIcon";

const LANDMARK_LINE_HEIGHT = 15;
/** Makes the small icon as easy to tap as the larger one, without showing. */
const PASSING_TAP_PADDING = (LANDMARK_PIN.size - PASSING_PIN.size) / 2;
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
  quiet = false,
  anchor,
  zIndex,
  nameZIndex = zIndex,
  onPress,
}: {
  name: string;
  location: ItineraryCoordinate;
  visible?: boolean;
  /** Show a landmark that the ride only passes, without competing with the stops. */
  quiet?: boolean;
  /** The point of the name that faces the landmark, or null to hide only the name. */
  anchor: { x: number; y: number } | null;
  zIndex: number;
  nameZIndex?: number;
  onPress: () => void;
}) {
  const place = anchor ?? { x: 0.5, y: 1 };
  const space = landmarkNameSpace(place, quiet ? PASSING_PIN : LANDMARK_PIN);
  return (
    <>
      <SnapshotMapMarker
        testID="journey-landmark-icon"
        coordinate={location}
        anchor={{ x: 0.5, y: quiet ? 0.5 : 1 }}
        snapshotKey={`landmark:${quiet}`}
        tappable={visible}
        onPress={onPress}
        opacity={visible ? 1 : 0}
        zIndex={zIndex}
      >
        {quiet ? (
          <View style={{ padding: PASSING_TAP_PADDING }}>
            <LandmarkIcon size={PASSING_PIN.size} quiet />
          </View>
        ) : (
          <View className="items-center">
            <LandmarkIcon size={LANDMARK_PIN.size} />
            <View
              className="w-0.5 bg-text-primary"
              style={{ height: LANDMARK_PIN.above - LANDMARK_PIN.size }}
            />
          </View>
        )}
      </SnapshotMapMarker>
      <SnapshotMapMarker
        testID="journey-landmark-label"
        coordinate={location}
        anchor={place}
        snapshotKey={`${name}:${place.x}:${place.y}`}
        tappable={false}
        opacity={visible && anchor ? 1 : 0}
        zIndex={nameZIndex}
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
            quiet={quiet}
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
  quiet,
  align,
}: {
  name: string;
  quiet: boolean;
  align: "left" | "center" | "right";
}) {
  const text = landmarkLines(name).join("\n");
  const weight = quiet ? "medium" : "bold";
  const style = { lineHeight: LANDMARK_LINE_HEIGHT, textAlign: align };
  return (
    <View className="p-0.5">
      {TEXT_OUTLINE.map(([left, top]) => (
        <AppText
          key={`${left}:${top}`}
          weight={weight}
          className="absolute text-small text-white"
          style={[style, { left: 2 + left, top: 2 + top }]}
          accessibilityElementsHidden
          importantForAccessibility="no"
        >
          {text}
        </AppText>
      ))}
      <AppText
        weight={weight}
        className={`text-small ${quiet ? "text-text-secondary" : "text-text-primary"}`}
        style={style}
      >
        {text}
      </AppText>
    </View>
  );
}
