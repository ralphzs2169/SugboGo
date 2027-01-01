import { MaterialCommunityIcons } from "@expo/vector-icons";
import type { ComponentProps, ReactNode } from "react";
import type { LocationObject } from "expo-location";
import { useContext, useEffect } from "react";
import { ScrollView, View } from "react-native";

import { calculateDistanceInKm } from "@/shared/utils/distance.utils";
import AppText from "@/shared/components/AppText";
import {
  BookmarkTourSurfaceContext,
  useBookmarkTourSurface,
} from "@/features/guided-tour/hooks/useBookmarkTourSurface";

import type { BusinessImpressionObservation } from "../../hooks/useBusinessImpressions";
import type { ExploreBusiness } from "../../types/exploreBusiness.types";
import ExploreSectionHeader from "../ExploreSectionHeader";
import BusinessCard from "@/features/pockets/components/PocketBusinessCard";

type Props = {
  readOnly?: boolean;
  title: string;
  subtitle: string;
  titleIcon?: ComponentProps<typeof MaterialCommunityIcons>["name"];
  showHeading?: boolean;
  compactHeading?: boolean;
  businesses: ExploreBusiness[];
  impressions: BusinessImpressionObservation;
  userLocation: LocationObject | null;
  cardVariant?: "default" | "featured";
  availabilityLabel?:
    string | ((business: ExploreBusiness) => string | undefined);
  hiddenGemsOnly?: boolean;
  headerContent?: ReactNode;
  sectionTestID: string;
  scrollTestID: string;
  impressionTestIDPrefix: string;
  onBusinessPress: (
    businessId: number,
    distance: number | null,
    distanceAccuracy: number | null,
  ) => void;
  onSeeAll?: () => void;
  seeAllAccessibilityLabel?: string;
};

/**
 * Displays a horizontal Explore business carousel.
 *
 * Preserves backend ordering, calculates optional local distance, reports
 * impression visibility, and uses the shared Explore section heading.
 */
export default function ExploreBusinessCarousel({
  readOnly = false,
  title,
  subtitle,
  titleIcon,
  showHeading = true,
  compactHeading = false,
  businesses,
  impressions,
  userLocation,
  cardVariant = "default",
  availabilityLabel,
  hiddenGemsOnly = false,
  headerContent,
  sectionTestID,
  scrollTestID,
  impressionTestIDPrefix,
  onBusinessPress,
  onSeeAll,
  seeAllAccessibilityLabel,
}: Props) {
  const { retainBusinesses } = impressions;
  const bookmarkSurface = useContext(BookmarkTourSurfaceContext);
  const bookmarkTour = useBookmarkTourSurface(
    bookmarkSurface?.route ?? null,
    bookmarkSurface?.blocked,
    bookmarkSurface?.getViewport,
  );

  useEffect(() => {
    retainBusinesses(businesses.map((business) => business.id));
  }, [businesses, retainBusinesses]);

  useEffect(() => {
    return () => {
      retainBusinesses([]);
    };
  }, [retainBusinesses]);

  return (
    <View
      testID={sectionTestID}
      className={`bg-surface ${showHeading ? "py-6" : "pb-6 pt-3"}`}
      onLayout={impressions.onSectionLayout}
    >
      {/* Section heading */}
      {showHeading && compactHeading && (
        <AppText
          weight="semibold"
          accessibilityRole="header"
          className="mb-3 px-4 text-base text-text-primary"
        >
          {title}
        </AppText>
      )}
      {showHeading && !compactHeading && (
        <ExploreSectionHeader
          title={title}
          subtitle={subtitle}
          titleIcon={titleIcon}
          onSeeAll={onSeeAll}
          seeAllAccessibilityLabel={seeAllAccessibilityLabel}
        />
      )}

      {headerContent}

      {/* Business carousel */}
      <BookmarkTourSurfaceContext.Provider value={bookmarkTour.surface}>
        <ScrollView
          ref={bookmarkTour.attachViewport}
          testID={scrollTestID}
          onLayout={(event) => {
            impressions.onListLayout(event);
            bookmarkTour.onLayout?.();
          }}
          onScroll={(event) => {
            impressions.onHorizontalScroll(event);
            bookmarkTour.onScroll();
          }}
          onScrollBeginDrag={bookmarkTour.onScroll}
          onMomentumScrollBegin={bookmarkTour.onScroll}
          onContentSizeChange={bookmarkTour.onContentSizeChange}
          scrollEventThrottle={16}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName={`items-stretch gap-3 px-4 ${hiddenGemsOnly || businesses.some((business) => business.is_hidden_gem) ? "pt-3" : ""}`}
        >
          {businesses.map((business) => {
            const distance =
              userLocation !== null
                ? calculateDistanceInKm(
                    userLocation.coords.latitude,
                    userLocation.coords.longitude,
                    business.location.latitude,
                    business.location.longitude,
                  )
                : null;

            return (
              <View
                key={business.id}
                testID={`${impressionTestIDPrefix}-${business.id}`}
                collapsable={false}
                onLayout={(event) => impressions.onCardLayout(business.id, event)}
              >
                <BusinessCard
                  fillCarouselHeight
                  readOnly={readOnly}
                  business={business}
                  distance={distance}
                  distanceAccuracy={userLocation?.coords.accuracy ?? null}
                  variant={cardVariant}
                  availabilityLabel={
                    typeof availabilityLabel === "function"
                      ? availabilityLabel(business)
                      : availabilityLabel
                  }
                  isHiddenGem={hiddenGemsOnly || business.is_hidden_gem === true}
                  onPress={() =>
                    onBusinessPress(
                      business.id,
                      distance,
                      userLocation?.coords.accuracy ?? null,
                    )
                  }
                />
              </View>
            );
          })}
        </ScrollView>
      </BookmarkTourSurfaceContext.Provider>
    </View>
  );
}
