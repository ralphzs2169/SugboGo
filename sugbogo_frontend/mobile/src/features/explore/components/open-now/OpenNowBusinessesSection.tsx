import type { LocationObject } from "expo-location";
import { View } from "react-native";

import AppText from "@/shared/components/AppText";
import ErrorState from "@/shared/components/ErrorState";
import InfoBanner from "@/shared/components/InfoBanner";
import SafePressable from "@/shared/components/SafePressable";
import useApiErrorNotification from "@/shared/hooks/useApiErrorNotification";

import type useOpenNowBusinesses from "../../hooks/useOpenNowBusinesses";
import type { BusinessImpressionObservation } from "../../hooks/useBusinessImpressions";
import type { OpenNowPreviewMode } from "../../types/exploreBusiness.types";
import { formatNextOpening } from "../../utils/businessHours.utils";
import ExploreBusinessCarousel from "../business-carousel/ExploreBusinessCarouselSection";
import ExploreBusinessCarouselSkeleton from "../business-carousel/ExploreBusinessCarouselSkeleton";
import ExploreSectionEmptyState from "../ExploreSectionEmptyState";
import ExploreSectionHeader from "../ExploreSectionHeader";

type Props = {
  feed: ReturnType<typeof useOpenNowBusinesses>;
  userLocation: LocationObject | null;
  isLocating: boolean;
  locationIssue: "denied" | "unavailable" | null;
  isUsingLastLocation: boolean;
  onResolveLocation: () => void;
  impressions: BusinessImpressionObservation;
  onBusinessPress: (
    businessId: number,
    distance: number | null,
    distanceAccuracy: number | null,
  ) => void;
};

// Titles must match the returned places so a closed one is never called open.
const HEADINGS: Record<
  OpenNowPreviewMode,
  { title: string; subtitle: string }
> = {
  open_nearby: {
    title: "Open Now Near You",
    subtitle: "Discover places open within 3 km, based on listed hours.",
  },
  open_farther: {
    title: "Open Now Around Cebu",
    subtitle: "Nothing is listed as open within 3 km, so here are places farther away.",
  },
  opening_soon: {
    title: "Opening Soon Near You",
    subtitle: "Nothing nearby is listed as open right now. These places open next.",
  },
};

const LOCATION_MESSAGES = {
  denied: {
    title: "See what’s open near you",
    description: "Turn on location to find places open around you.",
    actionTitle: "Turn on location",
  },
  unavailable: {
    title: "Couldn’t find your location",
    description: "Check that your phone’s location is on, then try again.",
    actionTitle: "Try again",
  },
} as const;

/**
 * Presents up to six nearby open places using Explore's existing carousel.
 *
 * Names the server's fallback when nothing nearby is open, and keeps its place
 * on the page while location is off. Hides only when every fallback is empty.
 */
export default function OpenNowBusinessesSection({
  feed,
  userLocation,
  isLocating,
  locationIssue,
  isUsingLastLocation,
  onResolveLocation,
  impressions,
  onBusinessPress,
}: Props) {
  const heading = HEADINGS[feed.mode] ?? HEADINGS.open_nearby;
  const hasContent = feed.businesses.length > 0;
  const hasError = Boolean(feed.error || feed.isPaused);
  const showLoading =
    !hasContent && !feed.isPaused && (isLocating || feed.isLoading);

  useApiErrorNotification({
    error: feed.error,
    toastId: "open-now-businesses-error",
    title: "Unable to load nearby open places",
    fallbackMessage: "Please try again.",
  });

  if (!showLoading && userLocation === null) {
    if (locationIssue === null) return null;

    const message = LOCATION_MESSAGES[locationIssue];
    return (
      <View className="py-6" testID="open-now-section">
        {/* Location recovery */}
        <ExploreSectionHeader {...HEADINGS.open_nearby} />
        <ExploreSectionEmptyState
          icon="map-marker-off-outline"
          title={message.title}
          description={message.description}
          actionTitle={message.actionTitle}
          onAction={onResolveLocation}
        />
      </View>
    );
  }

  if (!showLoading && !hasContent && !hasError) {
    return null;
  }

  const locationNotice =
    hasContent && isUsingLastLocation && userLocation !== null ? (
      <View className="mb-3 px-4" accessibilityLiveRegion="polite">
        <InfoBanner
          title="Using your last known location"
          icon="map-marker-outline"
          variant="info"
        >
          <AppText className="text-sm leading-5 text-text-secondary">
            Couldn’t update your location. Showing places near your last
            location.
          </AppText>
        </InfoBanner>
      </View>
    ) : null;

  if (showLoading || !hasContent) {
    return (
      <View className="py-6" testID="open-now-section">
        {/* Section identity and location context */}
        <ExploreSectionHeader {...HEADINGS.open_nearby} />

        {/* Initial loading and request recovery */}
        {showLoading ? (
          <ExploreBusinessCarouselSkeleton variant="default" />
        ) : (
          <ErrorState
            title="Unable to load nearby open places"
            description="We couldn't check which places are open nearby."
            primaryActionTitle="Retry"
            onPrimaryAction={() => void feed.refetch()}
            size="section"
            icon="store-off-outline"
          />
        )}
      </View>
    );
  }

  return (
    /* Ranked discovery preview and availability context */
    <ExploreBusinessCarousel
      title={heading.title}
      subtitle={heading.subtitle}
      businesses={feed.businesses}
      impressions={impressions}
      userLocation={userLocation}
      cardVariant="default"
      availabilityLabel={(business) => formatNextOpening(business.next_opening)}
      sectionTestID="open-now-section"
      scrollTestID="open-now-scroll"
      impressionTestIDPrefix="open-now-impression"
      onBusinessPress={onBusinessPress}
      headerContent={
        <>
          {locationNotice}
          {hasError && (
            <View className="mb-3 px-4">
              <InfoBanner
                title={
                  feed.isPaused
                    ? "You’re offline"
                    : "Couldn’t update availability"
                }
                variant="info"
              >
                <AppText className="text-sm leading-5 text-text-secondary">
                  Showing previously loaded places. Opening status may have
                  changed.
                </AppText>
                <SafePressable
                  accessibilityRole="button"
                  accessibilityLabel="Retry nearby open places"
                  disabled={feed.isFetching}
                  accessibilityState={{ disabled: feed.isFetching }}
                  onPress={() => void feed.refetch()}
                  className="min-h-12 cursor-pointer justify-center self-start py-3 active:opacity-80"
                >
                  <AppText weight="semibold" className="text-sm text-text-info">
                    Retry
                  </AppText>
                </SafePressable>
              </InfoBanner>
            </View>
          )}
        </>
      }
    />
  );
}
