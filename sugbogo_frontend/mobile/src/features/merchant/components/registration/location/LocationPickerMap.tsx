import { useEffect, useRef, useState } from "react";
import MapView, {
  Marker,
  PROVIDER_GOOGLE,
  type Details,
  type Region,
} from "react-native-maps";
import { useIsFocused } from "expo-router";
import { Platform, View } from "react-native";
import MapMarker from "@/shared/components/MapMarker";
import { ANDROID_LIGHT_MAP_STYLE } from "@/shared/constants/androidLightMapStyle";
import { MAP_STYLE } from "@/features/merchant/constants/registration/map.constants";

import useMarkerTracksChanges from "@/features/merchant/hooks/registration/useMarkerTracksChanges";
import LocationMapPreviewOverlay from "./MapPreviewOverlay";

type LocationPickerMapProps = {
  latitude: number | null;
  longitude: number | null;
  onOpenPicker?: () => void;
  /** Reports the spot under the fixed pin after the user moves or zooms. */
  onLocationSelect?: (
    latitude: number,
    longitude: number,
    isZoomedIn: boolean,
  ) => void;
  /** Reports when the user starts moving the map and when it comes to rest. */
  onMovingChange?: (isMoving: boolean) => void;
  /** Whether the map moves to the selected location when that changes. */
  followSelection?: boolean;
  fullScreen?: boolean;
  interactionEnabled?: boolean;
  showLocationPreviewOverlay?: boolean;
  previewHeight?: number;
};

const PREVIEW_MAP_HEIGHT = 256;
const SELECTED_LOCATION_DELTA = 0.01;
const INITIAL_LOCATION_DELTA = 0.05;
const MAP_ANIMATION_DURATION = 500;
// Wider views than this are too coarse to place a pin on an entrance.
const PRECISE_LOCATION_DELTA = 0.02;
// Share of the visible map that counts as noise, such as after a pinch.
const PIN_MOVE_THRESHOLD = 0.003;
// Keeps Google's logo clear of the sheet. Equal on both edges, because the
// fixed pin relies on the map staying centered in its own view.
const PICKER_EDGE_PADDING = 24;
const PIN_DOT_RADIUS = 2.5;

const DEFAULT_MAP_REGION = {
  latitude: 10.3157,
  longitude: 123.8854,
  latitudeDelta: INITIAL_LOCATION_DELTA,
  longitudeDelta: INITIAL_LOCATION_DELTA,
};

/**
 * Displays a Google Map for the business location flow.
 *
 * In preview mode, the map is non-interactive and tapping it
 * opens the full-screen location picker.
 *
 * In picker mode, the pin stays fixed at the center and users
 * move the map under it, so a finger never covers the spot.
 *
 * When selected coordinates are provided, the map automatically
 * centers on the selected location.
 */
export default function LocationPickerMap({
  latitude,
  longitude,
  onOpenPicker,
  onLocationSelect,
  onMovingChange,
  followSelection = true,
  fullScreen = false,
  interactionEnabled = true,
  showLocationPreviewOverlay = true,
  previewHeight = PREVIEW_MAP_HEIGHT,
}: LocationPickerMapProps) {
  // Forces the preview map to remount (fresh native surface) each time
  // this screen regains focus — see the `key` prop below.
  const isFocused = useIsFocused();

  const mapRef = useRef<MapView>(null);
  const [isMapReady, setIsMapReady] = useState(false);
  const [overlayHeight, setOverlayHeight] = useState(0);

  const hasSelectedLocation = latitude !== null && longitude !== null;

  const markerTracksChanges = useMarkerTracksChanges(hasSelectedLocation);

  function handleRegionChangeStart(_region: Region, details: Details) {
    if (details?.isGesture) {
      onMovingChange?.(true);
    }
  }

  function handleRegionChangeComplete(region: Region, details: Details) {
    onMovingChange?.(false);

    // Moving to a selection must not replace it with a rounded position.
    if (!details?.isGesture || !onLocationSelect) {
      return;
    }

    // A pinch only zooms, so it keeps the exact selected coordinates.
    const threshold = region.latitudeDelta * PIN_MOVE_THRESHOLD;
    const isSameSpot =
      hasSelectedLocation &&
      Math.abs(region.latitude - latitude) < threshold &&
      Math.abs(region.longitude - longitude) < threshold;

    onLocationSelect(
      isSameSpot ? latitude : region.latitude,
      isSameSpot ? longitude : region.longitude,
      region.latitudeDelta <= PRECISE_LOCATION_DELTA,
    );
  }

  // Center the map on the currently selected business location.
  function moveToSelectedLocation() {
    if (
      !followSelection ||
      !isMapReady ||
      !mapRef.current ||
      latitude === null ||
      longitude === null
    ) {
      return;
    }

    mapRef.current.animateToRegion(
      {
        latitude,
        longitude,
        latitudeDelta: SELECTED_LOCATION_DELTA,
        longitudeDelta: SELECTED_LOCATION_DELTA,
      },
      MAP_ANIMATION_DURATION,
    );
  }

  // Recenter the map whenever the selected location or map readiness changes.
  // This handles in-screen changes (e.g. picking a new spot in the
  // full-screen picker) — it does NOT reliably handle the map being
  // revisited after navigating away and back, which is what the `key`
  // + `initialRegion` combo below is for instead.
  useEffect(() => {
    moveToSelectedLocation();
  }, [latitude, longitude, isMapReady, followSelection]);

  // What the map should be centered on the moment it mounts.
  const initialRegion = hasSelectedLocation
    ? {
        latitude,
        longitude,
        latitudeDelta: SELECTED_LOCATION_DELTA,
        longitudeDelta: SELECTED_LOCATION_DELTA,
      }
    : DEFAULT_MAP_REGION;

  const mapView = (
    <MapView
      // Changing `key` forces React to fully remount the MapView whenever
      // the preview screen regains focus. This is necessary because the
      // native map surface can go stale after being backgrounded during
      // navigation (e.g. going to the full-screen picker and back) —
      // `animateToRegion` can silently fail to move a stale surface.
      // Remounting guarantees a fresh surface, and pairing it with
      // `initialRegion` means it's correctly centered from the first
      // frame, with no animation needed.
      //
      // Only applied in preview mode — the full-screen picker stays
      // mounted throughout its own interactions, so it doesn't need this.
      key={
        !fullScreen && isFocused
          ? "focused"
          : !fullScreen
            ? "unfocused"
            : undefined
      }
      ref={mapRef}
      provider={PROVIDER_GOOGLE}
      customMapStyle={
        Platform.OS === "android"
          ? ANDROID_LIGHT_MAP_STYLE
          : Platform.OS === "ios"
            ? MAP_STYLE
            : undefined
      }
      pointerEvents={interactionEnabled ? "auto" : "none"}
      style={{
        width: "100%",
        height: fullScreen ? "100%" : previewHeight,
      }}
      onMapReady={() => setIsMapReady(true)}
      onRegionChangeStart={fullScreen ? handleRegionChangeStart : undefined}
      onRegionChangeComplete={
        fullScreen ? handleRegionChangeComplete : undefined
      }
      initialRegion={initialRegion}
      scrollEnabled={interactionEnabled}
      zoomEnabled={interactionEnabled}
      // Zooming keeps the center in place, and a flat map keeps the reported
      // center exactly under the fixed pin.
      scrollDuringRotateOrZoomEnabled={!fullScreen}
      rotateEnabled={interactionEnabled && !fullScreen}
      pitchEnabled={interactionEnabled && !fullScreen}
      // Tells the map how much of it is covered at the bottom (by the
      // "Location pinned" bar), so it centers pins in the visible area
      // rather than the full view, part of which is hidden behind that bar.
      mapPadding={
        fullScreen
          ? {
              top: PICKER_EDGE_PADDING,
              right: 0,
              bottom: PICKER_EDGE_PADDING,
              left: 0,
            }
          : { top: 0, right: 0, bottom: overlayHeight, left: 0 }
      }
    >
      {hasSelectedLocation && !fullScreen && (
        <Marker
          coordinate={{ latitude, longitude }}
          tracksViewChanges={markerTracksChanges}
        >
          <View collapsable={false}>
            <MapMarker variant="business" />
          </View>
        </Marker>
      )}
    </MapView>
  );

  if (onOpenPicker && showLocationPreviewOverlay) {
    return (
      <LocationMapPreviewOverlay
        isMapReady={isMapReady}
        hasSelectedLocation={hasSelectedLocation}
        onPress={onOpenPicker}
        onOverlayLayout={setOverlayHeight}
      >
        {mapView}
      </LocationMapPreviewOverlay>
    );
  }

  if (!fullScreen) {
    return mapView;
  }

  return (
    <View className="flex-1">
      {mapView}

      {/* Fixed pin, with the dot below it on the exact center */}
      <View
        pointerEvents="none"
        testID="location-picker-pin"
        className="absolute left-0 right-0 items-center"
        style={{
          bottom: "50%",
          transform: [{ translateY: PIN_DOT_RADIUS }],
        }}
      >
        <MapMarker variant="business" />
      </View>
    </View>
  );
}
