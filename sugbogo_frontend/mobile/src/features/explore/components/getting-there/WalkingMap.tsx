import { useEffect, useRef, useState } from "react";
import MapView, { Polyline, PROVIDER_GOOGLE } from "react-native-maps";

import { useAuthStore } from "@/features/auth/store/auth.store";

import type { ItineraryCoordinate } from "../../types/experimentalItinerary.types";
import {
  JOURNEY_MAP_STYLE,
  PADDING_SETTLE_MS,
  PictureMarker,
  StartDot,
} from "./ExperimentalItineraryMap";
import { WALK_COLOR } from "./ItineraryPresentation";

/** Leaves space for the avatar and business photo, which rise above their places. */
const FIT_PADDING = { top: 76, right: 56, bottom: 48, left: 56 };

/** Draw one walk from start to destination, in the same style as the walks of a jeepney trip. */
export default function WalkingMap({
  coordinates,
  destinationName,
  destinationPhotoUrl,
  headerBottom,
  panelOverlap,
  startsAtCurrentLocation,
}: {
  coordinates: ItineraryCoordinate[];
  destinationName: string;
  destinationPhotoUrl?: string | null;
  headerBottom: number;
  /** How far the panel below reaches over the map. */
  panelOverlap: number;
  /** The map's live location then marks the Explorer, so the start only needs a dot. */
  startsAtCurrentLocation: boolean;
}) {
  const avatarUrl = useAuthStore((state) => state.user?.avatar_url ?? null);
  const avatarKey = useAuthStore((state) => state.user?.avatar_key ?? null);
  const map = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
  const [hasSize, setHasSize] = useState(false);
  const start = coordinates[0];
  useEffect(() => {
    if (!ready || !hasSize) return;
    // Every run follows a padding change, which would cancel an earlier fit.
    const timer = setTimeout(
      () =>
        map.current?.fitToCoordinates(coordinates, {
          edgePadding: FIT_PADDING,
          animated: true,
        }),
      PADDING_SETTLE_MS,
    );
    return () => clearTimeout(timer);
  }, [ready, hasSize, coordinates, headerBottom, panelOverlap]);
  return (
    <MapView
      ref={map}
      testID="walking-map"
      provider={PROVIDER_GOOGLE}
      userInterfaceStyle="light"
      mapType="standard"
      customMapStyle={JOURNEY_MAP_STYLE}
      // Appears only when the Explorer already allows location access.
      showsUserLocation
      showsMyLocationButton={false}
      toolbarEnabled={false}
      style={{ flex: 1 }}
      // The padding setter fails before the native map exists.
      mapPadding={
        ready
          ? { top: headerBottom, left: 0, right: 0, bottom: panelOverlap }
          : undefined
      }
      onLayout={() => setHasSize(true)}
      initialRegion={{ ...start, latitudeDelta: 0.015, longitudeDelta: 0.015 }}
      onMapReady={() => setReady(true)}
      onMapLoaded={() => setReady(true)}
    >
      <Polyline
        testID="walking-path"
        coordinates={coordinates}
        strokeColor={WALK_COLOR}
        strokeWidth={5}
        lineDashPattern={[2, 5]}
      />
      <PictureMarker
        testID="explorer-location-marker"
        coordinate={start}
        title="Starting point"
        visible={!startsAtCurrentLocation}
        variant="explorer"
        imageUrl={avatarUrl}
        avatarKey={avatarKey}
      />
      <StartDot coordinate={start} visible={startsAtCurrentLocation} />
      <PictureMarker
        testID="business-destination-marker"
        coordinate={coordinates[coordinates.length - 1]}
        title={destinationName}
        variant="destination"
        imageUrl={destinationPhotoUrl}
      />
    </MapView>
  );
}
