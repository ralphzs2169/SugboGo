import { View } from "react-native";

import AppText from "@/shared/components/AppText";
import SnapshotMapMarker from "@/shared/components/map-related/SnapshotMapMarker";
import type { ItineraryCoordinate } from "../../types/experimentalItinerary.types";
import {
  LANDMARK_PIN,
  landmarkLines,
  landmarkNameSpace,
  PASSING_PIN,
  type LandmarkAnchor,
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
export function landmarkSize(name: string, hasBacking = false) {
  const lines = landmarkLines(name);
  return {
    width:
      (hasBacking ? 16 : 8) +
      Math.max(...lines.map((line) => line.length)) * 6.6,
    height: 4 + lines.length * LANDMARK_LINE_HEIGHT,
  };
}

/** Point out a landmark that helps people recognize a place. */
export default function LandmarkMarker({
  name,
  location,
  visible = true,
  quiet = false,
  hasBacking = false,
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
  /** Put the name on white, where it can cross the map's street names. */
  hasBacking?: boolean;
  /** The point of the name that faces the landmark, or null to hide only the name. */
  anchor: LandmarkAnchor | null;
  zIndex: number;
  nameZIndex?: number;
  onPress: () => void;
}) {
  const place: LandmarkAnchor = anchor ?? { x: 0.5, y: 1 };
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
        anchor={{ x: place.x, y: place.y }}
        snapshotKey={`${name}:${place.x}:${place.y}:${place.lift ?? 0}`}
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
          <LandmarkName
            name={name}
            quiet={quiet}
            hasBacking={hasBacking}
            align={place.x === 0 ? "left" : place.x === 1 ? "right" : "center"}
          />
        </View>
      </SnapshotMapMarker>
    </>
  );
}
/** Outline the name in white, as the map does, unless it has its own backing. */
function LandmarkName({
  name,
  quiet,
  hasBacking,
  align,
}: {
  name: string;
  quiet: boolean;
  hasBacking: boolean;
  align: "left" | "center" | "right";
}) {
  const text = landmarkLines(name).join("\n");
  const weight = quiet ? "medium" : "bold";
  const style = { lineHeight: LANDMARK_LINE_HEIGHT, textAlign: align };
  return (
    <View
      className={hasBacking ? "rounded-md bg-white px-1.5 py-0.5" : "p-0.5"}
    >
      {(hasBacking ? [] : TEXT_OUTLINE).map(([left, top]) => (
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
