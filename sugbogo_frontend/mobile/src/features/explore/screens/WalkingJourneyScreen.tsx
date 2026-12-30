import { useMemo, useRef, useState } from "react";
import { Linking, View } from "react-native";
import { router } from "expo-router";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

import { getAuthSessionGeneration } from "@/shared/api/authSessionGeneration.service";
import AppText from "@/shared/components/AppText";
import ErrorState from "@/shared/components/ErrorState";

import {
  JourneyHeader,
  WalkBadge,
} from "../components/getting-there/ItineraryPresentation";
import JeepneyRouteContextCard from "../components/getting-there/jeepney-guidance/jeep-guide-map/JeepneyRouteContextCard";
import {
  GoogleMapsLink,
  OPENSTREETMAP_COPYRIGHT,
} from "../components/getting-there/JourneyTimeline";
import WalkingMap from "../components/getting-there/WalkingMap";
import useBusinessDetailSource from "../hooks/useBusinessDetailSource";
import { openGoogleMapsWalkingDirections } from "../services/googleMapsHandoff.service";
import { useItinerarySelectionStore } from "../stores/itinerarySelection.store";
import { useJourneyOriginStore } from "../stores/journeyOrigin.store";
import {
  formatJourneyDistance,
  formatTripTime,
} from "../utils/directJourney.utils";
import { readSuggestedWalk, walkingMeters } from "../utils/walkingPath.utils";

/** The corner radius of the jeepney trip's sheet. The panel covers the map by as much. */
const PANEL_RADIUS = 24;

/** Show the whole trip on foot, on the path that its time was measured on. */
export default function WalkingJourneyScreen({
  businessId,
}: {
  businessId: number;
}) {
  const insets = useSafeAreaInsets();
  const businessSource = useBusinessDetailSource(businessId);
  const business = businessSource.business ?? businessSource.snapshot?.business;
  const stored = useItinerarySelectionStore((state) => state.walk);
  const origin = useJourneyOriginStore((state) =>
    state.businessId === businessId ? state.confirmedOrigin : null,
  );
  const [headerHeight, setHeaderHeight] = useState(64);
  const isOpening = useRef(false);
  const [hasFailed, setHasFailed] = useState(false);
  const search =
    stored?.businessId === businessId &&
    stored.generation === getAuthSessionGeneration()
      ? stored.search
      : null;
  const path = useMemo(() => search && readSuggestedWalk(search), [search]);

  if (!search?.walking || !path)
    return (
      <SafeAreaView className="flex-1 bg-white">
        <JourneyHeader title="Jeepney Guide" />
        <ErrorState
          size="section"
          title="Search again for current journeys"
          description="Return to your journeys for a fresh walking path."
          primaryActionTitle="Back to journeys"
          onPrimaryAction={() => router.back()}
        />
      </SafeAreaView>
    );

  const { origin: start, destination, walking } = search;
  const name = business?.business_name ?? stored?.destinationName ?? "";

  async function openGoogleMaps() {
    if (isOpening.current) return;
    isOpening.current = true;
    setHasFailed(false);
    const result = await openGoogleMapsWalkingDirections(start, destination);
    setHasFailed(result !== "opened");
    isOpening.current = false;
  }

  return (
    <View className="flex-1 bg-white">
      <View className="flex-1">
        <WalkingMap
          coordinates={path.coordinates}
          destinationName={name}
          destinationPhotoUrl={business?.display_cover_photo_url}
          headerBottom={insets.top + 12 + headerHeight}
          panelOverlap={PANEL_RADIUS}
          startsAtCurrentLocation={origin?.type !== "selected"}
        />
        <View
          pointerEvents="box-none"
          className="absolute left-0 right-0 px-screen-x"
          style={{ top: insets.top + 12 }}
          onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}
        >
          <JeepneyRouteContextCard
            businessName={name}
            businessCoverPhotoUrl={business?.display_cover_photo_url}
            backLabel="Back to journeys"
            onBack={() => router.back()}
          />
        </View>
      </View>

      {/* Match the summary and steps of a jeepney trip's sheet. Everything fits, so it stays still. */}
      <View
        testID="walking-panel"
        className="bg-white pt-5"
        style={{
          marginTop: -PANEL_RADIUS,
          borderTopLeftRadius: PANEL_RADIUS,
          borderTopRightRadius: PANEL_RADIUS,
          paddingBottom: Math.max(insets.bottom, 12),
        }}
      >
        <View className="border-b border-border-primary px-5 pb-3">
          <View className="flex-row items-center gap-3">
            <AppText weight="bold" className="text-base">
              About {formatTripTime(walking.estimated_minutes)}
            </AppText>
            <WalkBadge />
          </View>
          <AppText className="mt-1 text-xs text-text-secondary">
            ~{formatJourneyDistance(walkingMeters(walking))} walk
          </AppText>
        </View>
        <View className="px-5 pt-3">
          <GoogleMapsLink
            usesFootpaths={path.usesFootpaths}
            hasFailed={hasFailed}
            onPress={openGoogleMaps}
          />
          <AppText
            className="mt-4 text-[10px] text-text-secondary"
            accessibilityRole="link"
            onPress={() => {
              void Linking.openURL(OPENSTREETMAP_COPYRIGHT).catch(() => {});
            }}
          >
            Walking path © OpenStreetMap contributors
          </AppText>
        </View>
      </View>
    </View>
  );
}
