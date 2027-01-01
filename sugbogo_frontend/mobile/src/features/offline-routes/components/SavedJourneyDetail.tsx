import { MaterialCommunityIcons } from "@expo/vector-icons";
import { router } from "expo-router";
import { ScrollView, View } from "react-native";

import { theme } from "@/constants/theme";
import { useAuthStore } from "@/features/auth/store/auth.store";
import ArrivalLandmarkGuidance from "@/features/explore/components/getting-there/ArrivalLandmarkGuidance";
import { RouteBadge } from "@/features/explore/components/getting-there/ItineraryPresentation";
import MerchantAccessDirections from "@/features/explore/components/getting-there/MerchantAccessDirections";
import JourneyStep from "@/features/explore/components/getting-there/jeepney-guidance/JourneyStep";
import { useJourneyOriginStore } from "@/features/explore/stores/journeyOrigin.store";
import { formatJourneyDistance } from "@/features/explore/utils/directJourney.utils";
import AppText from "@/shared/components/AppText";
import Button from "@/shared/components/Button";
import WarningNote from "@/shared/components/WarningNote";
import { calculateDistanceInKm } from "@/shared/utils/distance.utils";

import {
  needsJourneyReview,
  type SavedDirectJourneySnapshot,
  type SavedJourneySnapshot,
} from "../utils/savedJourney.utils";
import { SavedTripSteps, SavedTripSummary } from "./SavedTripGuidance";

/** Names the route of a journey saved by an earlier version of the app. */
function SavedDirectJourneyHeading({
  snapshot,
}: {
  snapshot: SavedDirectJourneySnapshot;
}) {
  const { jeepney_route_code, ride, route_variant } = snapshot.journey;
  return (
    <View className="gap-1">
      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
        <AppText weight="bold" className="text-base text-text-primary">
          {formatJourneyDistance(ride.approximate_distance_meters)} ride
        </AppText>
        <RouteBadge code={jeepney_route_code} index={0} compact />
      </View>
      <AppText className="text-xs leading-5 text-text-secondary">
        {route_variant.origin.name} → {route_variant.destination.name}
      </AppText>
    </View>
  );
}

/** Leads with the time and routes of a saved trip, whichever version saved it. */
export function SavedJourneyHeading({
  snapshot,
}: {
  snapshot: SavedJourneySnapshot;
}) {
  return snapshot.formatVersion === 2 ? (
    <SavedTripSummary trip={snapshot.trip} prominent />
  ) : (
    <SavedDirectJourneyHeading snapshot={snapshot} />
  );
}

/** Names where a saved trip starts, or its coordinates when the place had no name. */
export function savedJourneyStart({ origin }: SavedJourneySnapshot) {
  const isUnnamed = ["Current location", "Selected map location"].includes(
    origin.label.trim(),
  );
  return isUnnamed
    ? `${origin.latitude.toFixed(5)}, ${origin.longitude.toFixed(5)}`
    : origin.label;
}

/** Lists the steps of a journey saved by an earlier version of the app. */
function SavedDirectJourneySteps({
  snapshot,
}: {
  snapshot: SavedDirectJourneySnapshot;
}) {
  return (
    <>
      <JourneyStep
        number={1}
        variant="origin"
        title={`Board at ${snapshot.journey.boarding_transit_point.name}`}
        detail={`${formatJourneyDistance(
          calculateDistanceInKm(
            snapshot.origin.latitude,
            snapshot.origin.longitude,
            snapshot.journey.boarding_transit_point.latitude,
            snapshot.journey.boarding_transit_point.longitude,
          ) * 1000,
        )} from saved starting point`}
      />
      <JourneyStep
        number={2}
        icon="bus"
        title={`Take ${snapshot.journey.jeepney_route_code}`}
        detail={`Toward ${snapshot.journey.route_variant.destination.name} · ${formatJourneyDistance(snapshot.journey.ride.approximate_distance_meters)} ride`}
      />
      <JourneyStep
        number={3}
        variant="destination"
        title={`Get off at ${snapshot.journey.alighting_transit_point.name}`}
        detail={`${formatJourneyDistance(
          calculateDistanceInKm(
            snapshot.journey.alighting_transit_point.latitude,
            snapshot.journey.alighting_transit_point.longitude,
            snapshot.journey.business_location.latitude,
            snapshot.journey.business_location.longitude,
          ) * 1000,
        )} from ${snapshot.business.name}`}
        supportingLabel="Nearby landmark"
        supportingText={snapshot.journey.landmark_context?.name}
        isLast
      />
      <AppText className="mt-4 border-t border-border-primary/60 pt-3 text-xs leading-5 text-text-tertiary">
        Access distances are straight-line estimates from your saved starting
        point.
      </AppText>
    </>
  );
}

/** Shows a short day, with the year once it is not this year. */
function savedDay(savedAt: string) {
  const date = new Date(savedAt);
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year:
      date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

/** Says when the trip was saved, and warns only when the passenger should check something. */
function SavedStatus({
  savedAt,
  isUnavailable,
}: {
  savedAt: string;
  isUnavailable: boolean;
}) {
  const needsReview = needsJourneyReview(savedAt);
  const day = savedDay(savedAt);
  const warning = isUnavailable
    ? "This place is not listed right now. Check that it is open before you go."
    : needsReview
      ? `Saved ${day}. Check it online before you go.`
      : null;
  return (
    <View className="mt-3 gap-3">
      {/* The warning for an old trip already says when it was saved. */}
      {(isUnavailable || !needsReview) && (
        <View className="flex-row items-center gap-1.5">
          <MaterialCommunityIcons
            name="check-circle-outline"
            size={16}
            color={theme.extends.colors.border.success}
            accessible={false}
          />
          <AppText className="text-xs text-text-secondary">
            Saved {day} · Works offline
          </AppText>
        </View>
      )}
      {warning && <WarningNote>{warning}</WarningNote>}
    </View>
  );
}

/** Shows one saved trip like the live guide, without needing a map, GPS, or a connection. */
export default function SavedJourneyDetail({
  snapshot,
  isUnavailable,
  online,
}: {
  snapshot: SavedJourneySnapshot;
  /** The business was confirmed to be no longer listed. */
  isUnavailable: boolean;
  online: boolean;
}) {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const { business, origin } = snapshot;
  const start = savedJourneyStart(snapshot);

  /** Search again from the saved start, so that the live guide shows the same trip. */
  function openLiveGuide() {
    useJourneyOriginStore.getState().confirmOrigin(business.id, {
      type: "selected",
      latitude: origin.latitude,
      longitude: origin.longitude,
      label: start,
    });
    router.push({
      pathname: "/(explorer)/business/[businessId]/jeepney-guide",
      params: { businessId: String(business.id) },
    });
  }

  return (
    <View className="flex-1">
      <ScrollView className="flex-1" contentContainerClassName="pb-6">
        {/* The trip, in the same order as the live guide */}
        <View className="border-b border-border-primary px-screen-x pb-4 pt-2">
          <AppText
            weight="bold"
            className="text-[9px] uppercase tracking-wide text-brand"
          >
            Going to
          </AppText>
          <AppText
            accessibilityRole="header"
            weight="bold"
            className="text-lg text-text-primary"
          >
            {business.name}
          </AppText>
          <AppText
            className="mb-3 mt-0.5 text-xs leading-5 text-text-secondary"
            numberOfLines={2}
          >
            From {start}
          </AppText>
          <SavedJourneyHeading snapshot={snapshot} />
          <SavedStatus
            savedAt={snapshot.savedAt}
            isUnavailable={isUnavailable}
          />
        </View>
        {/* Text guidance remains usable without map tiles or GPS */}
        <View className="gap-5 px-screen-x pt-5">
          <View>
            {snapshot.formatVersion === 2 ? (
              <SavedTripSteps
                trip={snapshot.trip}
                destinationName={business.name}
              />
            ) : (
              <SavedDirectJourneySteps snapshot={snapshot} />
            )}
          </View>
          {snapshot.formatVersion === 1 && (
            <ArrivalLandmarkGuidance
              landmark={snapshot.journey.arrival_landmark}
            />
          )}
          <MerchantAccessDirections
            directions={business.access_directions}
            presentation="inline"
            className=""
          />
        </View>
      </ScrollView>
      {/* The live guide needs a connection, an account, and a listed business */}
      {online && isAuthenticated && !isUnavailable && (
        <View className="border-t border-border-primary bg-surface px-screen-x py-3">
          <Button
            title="Open live guide"
            variant="soft"
            rounded="full"
            size="sm"
            className="min-h-12"
            icon={
              <MaterialCommunityIcons
                name="map-outline"
                size={18}
                color={theme.extends.colors.brand}
                accessible={false}
              />
            }
            onPress={openLiveGuide}
          />
        </View>
      )}
    </View>
  );
}
