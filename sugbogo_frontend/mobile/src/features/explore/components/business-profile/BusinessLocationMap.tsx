import { useRef, useState } from "react";
import { Platform } from "react-native";
import MapView, { Marker, PROVIDER_GOOGLE } from "react-native-maps";

import { MAP_STYLE } from "@/features/merchant/constants/registration/map.constants";
import MapMarker from "@/shared/components/MapMarker";
import type {
  ExploreBusinessLandmark,
  ExploreBusinessLocation,
} from "../../types/exploreBusiness.types";
import {
  markerBox,
  placeLandmarks,
  regionWithLandmarks,
  validCoordinate,
} from "../../utils/journeyMap.utils";
import LandmarkMarker, { landmarkSize } from "../getting-there/LandmarkMarker";

const NO_LANDMARKS: ExploreBusinessLandmark[] = [];
/** The business pin with its stand, which rises above the coordinate. */
const PIN_BOX = { width: 36, above: 50 };
const SCREEN_MARGIN = 8;

type Props = {
  location: ExploreBusinessLocation;
  interactive?: boolean;
  bottomInset?: number;
  /** Shown to help people recognize the place once they are near. */
  landmarks?: ExploreBusinessLandmark[];
  /** The part of the map below floating content, which landmark names stay out of. */
  topInset?: number;
};

/** Shares the established business-map treatment without requesting the user's location. */
export default function BusinessLocationMap({
  location,
  interactive = false,
  bottomInset = 0,
  landmarks = NO_LANDMARKS,
  topInset = 0,
}: Props) {
  const { latitude, longitude } = location;
  const map = useRef<MapView>(null);
  const size = useRef({ width: 0, height: 0 });
  const arrangement = useRef(0);
  /** Which side of its pin each name uses, or null when it has no space. */
  const [anchors, setAnchors] = useState<ReturnType<typeof placeLandmarks>>([]);
  const [namedLandmark, setNamedLandmark] = useState<number | null>(null);
  // The jeepney arrival landmark gets the first choice of space for its name.
  const shown = landmarks
    .map((landmark) => ({
      ...landmark,
      location: { latitude: landmark.latitude, longitude: landmark.longitude },
    }))
    .filter((landmark) => validCoordinate(landmark.location))
    .sort(
      (first, second) =>
        Number(second.is_arrival_point) - Number(first.is_arrival_point),
    );

  /** Find space for the landmark names after the map moves. */
  async function arrangeNames() {
    const { width, height } = size.current;
    if (!shown.length || !width || !map.current?.pointForCoordinate) return;
    const version = ++arrangement.current;
    try {
      const [business, ...points] = await Promise.all(
        [{ latitude, longitude }, ...shown.map((item) => item.location)].map(
          (point) => map.current!.pointForCoordinate(point),
        ),
      );
      if (version !== arrangement.current) return;
      setAnchors(
        placeLandmarks(
          shown.map(({ name }, index) => ({
            point: points[index],
            ...landmarkSize(name),
          })),
          {
            covers: [markerBox(business, PIN_BOX)],
            visible: {
              left: SCREEN_MARGIN,
              right: width - SCREEN_MARGIN,
              top: topInset + SCREEN_MARGIN,
              bottom: height - bottomInset - SCREEN_MARGIN,
            },
          },
        ),
      );
    } catch {
      /* The pins stay, and the names appear after the next move. */
    }
  }

  return (
    <MapView
      ref={map}
      testID="business-location-map"
      key={`${latitude}:${longitude}`}
      provider={PROVIDER_GOOGLE}
      customMapStyle={Platform.OS === "ios" ? MAP_STYLE : undefined}
      googleMapId={
        Platform.OS === "android"
          ? process.env.EXPO_PUBLIC_GOOGLE_MAPS_MAP_ID
          : undefined
      }
      style={{ width: "100%", height: "100%" }}
      initialRegion={regionWithLandmarks(
        { latitude, longitude },
        shown.map((item) => item.location),
      )}
      onLayout={({ nativeEvent }) => {
        size.current = nativeEvent.layout;
      }}
      onMapLoaded={() => void arrangeNames()}
      onRegionChangeComplete={() => void arrangeNames()}
      mapPadding={{ top: 0, left: 0, right: 0, bottom: bottomInset }}
      scrollEnabled={interactive}
      zoomEnabled={interactive}
      rotateEnabled={interactive}
      pitchEnabled={false}
      zoomControlEnabled={false}
      toolbarEnabled={false}
      showsUserLocation={false}
      showsMyLocationButton={false}
      showsCompass={false}
    >
      {shown.map(({ name, location: place }, index) => (
        <LandmarkMarker
          key={`${name}-${index}`}
          name={name}
          location={place}
          anchor={
            anchors[index] ??
            (namedLandmark === index ? { x: 0.5, y: 1 } : null)
          }
          zIndex={1}
          onPress={() =>
            setNamedLandmark((current) => (current === index ? null : index))
          }
        />
      ))}
      <Marker
        coordinate={{ latitude, longitude }}
        tracksViewChanges
        // The stand's foot marks the exact place.
        anchor={{ x: 0.5, y: 1 }}
        zIndex={2}
      >
        <MapMarker variant="business" />
      </Marker>
    </MapView>
  );
}
