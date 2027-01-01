import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useState } from "react";
import {
  Animated,
  Pressable,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { theme } from "@/constants/theme";
import AppText from "@/shared/components/AppText";

import BusinessPocketButton from "./BusinessPocketButton";
import BusinessSentimentRating from "./BusinessSentimentRating";
import type { BusinessSentimentRating as Rating } from "../../types/businessRating.types";
import { usePresentedBusinessRating } from "../../hooks/businessRatingSync";
import { businessRatingValueAccessibilityLabel } from "../../utils/businessRating.utils";

type Props = {
  businessId: number;
  rating?: Rating | null;
  isPocketed: boolean | null;
  businessName: string;
  coverPhotoUrl: string | null;
  clusterIconName: keyof typeof MaterialCommunityIcons.glyphMap;
  clusterName: string;
  categoryName: string;
  isOwnBusiness: boolean;
  navOpacity: Animated.Value;
  identityOpacity: Animated.Value;
  translateY: Animated.Value;
  onShare: () => void;
  onGoBack: () => void;
  navigationVisible: boolean;
  identityVisible: boolean;
  onIdentityLayout?: (event: LayoutChangeEvent) => void;
};

/**
 * Displays the sticky header for the Explorer business profile.
 *
 * The navigation controls appear first as the business hero scrolls away.
 * The business identity appears at a later scroll threshold and includes
 * the business cover photo, name, cluster, and category.
 *
 * The header respects the device safe area and remains fixed above the
 * profile content while scrolling.
 */
export default function BusinessProfileStickyHeader({
  businessId,
  rating,
  isPocketed,
  businessName,
  coverPhotoUrl,
  clusterIconName,
  clusterName,
  categoryName,
  navOpacity,
  identityOpacity,
  translateY,
  isOwnBusiness,
  onShare,
  onGoBack,
  navigationVisible,
  identityVisible,
  onIdentityLayout,
}: Props) {
  const insets = useSafeAreaInsets();
  const currentRating = usePresentedBusinessRating(businessId, rating);
  const ratingLabel = businessRatingValueAccessibilityLabel(currentRating);
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const cover = coverPhotoUrl !== failedCover ? coverPhotoUrl : null;

  const navHeight = insets.top + 48;

  return (
    <Animated.View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        transform: [{ translateY }],
        zIndex: 999,
        elevation: 1,
      }}
    >
      {/* Navigation */}
      <Animated.View
        testID="business-profile-sticky-navigation"
        pointerEvents={navigationVisible ? "auto" : "none"}
        accessibilityElementsHidden={!navigationVisible}
        importantForAccessibility={
          navigationVisible ? "auto" : "no-hide-descendants"
        }
        style={{
          height: navHeight,
          opacity: navOpacity,
          paddingTop: insets.top,
          backgroundColor: "#ffffff",
        }}
      >
        <View className="h-12 flex-row items-center justify-between px-4">
          {/* Back */}
          <Pressable
            onPress={onGoBack}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            className="h-10 w-10 cursor-pointer items-center justify-center rounded-full active:opacity-80"
            android_ripple={{
              color: "rgba(0,0,0,0.08)",
              borderless: true,
            }}
          >
            <MaterialCommunityIcons
              name="chevron-left"
              size={26}
              color={theme.extends.colors.text.primary}
            />
          </Pressable>

          {/* Business actions */}
          <View className="-mx-1 h-12 flex-row items-center gap-2 px-1">
            {/* Share */}
            <Pressable
              onPress={onShare}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel={`Share ${businessName}`}
              className="h-10 w-10 cursor-pointer items-center justify-center rounded-full active:opacity-80"
              android_ripple={{
                color: "rgba(0,0,0,0.08)",
                borderless: true,
              }}
            >
              <MaterialCommunityIcons
                name="share-variant"
                size={20}
                color={theme.extends.colors.text.primary}
              />
            </Pressable>

            {/* Pocket */}
            <BusinessPocketButton
              businessId={businessId}
              isPocketed={isPocketed}
            />
          </View>
        </View>
      </Animated.View>

      {/* Business identity */}
      <Animated.View
        pointerEvents="none"
        testID="business-profile-sticky-identity"
        accessibilityElementsHidden={!identityVisible}
        importantForAccessibility={
          identityVisible ? "auto" : "no-hide-descendants"
        }
        onLayout={onIdentityLayout}
        style={{
          position: "absolute",
          top: navHeight,
          left: 0,
          right: 0,
          opacity: identityOpacity,
          backgroundColor: "#ffffff",
          paddingBottom: 10,
          borderBottomWidth: 1,
          borderBottomColor: "#e5e7eb",
        }}
      >
        <View className="flex-row items-center px-4">
          {cover ? (
            <Image
              source={{ uri: cover }}
              onError={() => setFailedCover(cover)}
              style={{
                width: 32,
                height: 32,
                borderRadius: 6,
              }}
              contentFit="cover"
            />
          ) : (
            <View className="h-8 w-8 items-center justify-center rounded-md bg-surface-secondary">
              <MaterialCommunityIcons
                name="store-outline"
                size={18}
                color={theme.extends.colors.text.secondary}
              />
            </View>
          )}

          <View
            className="ml-2 min-w-0 flex-1"
            accessible={ratingLabel ? true : undefined}
            accessibilityLabel={
              ratingLabel
                ? `${businessName}. ${clusterName} · ${categoryName}. ${ratingLabel}`
                : undefined
            }
          >
            <View className="flex-row items-center">
              <AppText
                weight="bold"
                className="flex-shrink text-base text-text-primary"
                numberOfLines={1}
              >
                {businessName}
              </AppText>

              {isOwnBusiness && (
                <View className="ml-1.5 flex-row items-center rounded-full bg-brand px-1.5 py-0.5">
                  <MaterialCommunityIcons
                    name="store-check-outline"
                    size={14}
                    color="#FFFFFF"
                  />
                </View>
              )}
            </View>

            <View className="mt-0.5 min-w-0 flex-row items-center">
              <MaterialCommunityIcons
                name={clusterIconName}
                size={14}
                color={theme.extends.colors.text.secondary}
              />

              <AppText
                weight="medium"
                className="ml-1 min-w-0 flex-1 text-xs text-text-secondary"
                numberOfLines={1}
              >
                {ratingLabel
                  ? `${categoryName} · ${clusterName}`
                  : `${clusterName} · ${categoryName}`}
              </AppText>
              {!!ratingLabel && (
                <View className="ml-1 shrink-0 flex-row items-center gap-1">
                  <AppText className="text-xs text-text-secondary">·</AppText>
                  <BusinessSentimentRating
                    businessId={businessId}
                    rating={currentRating}
                    variant="inline"
                  />
                </View>
              )}
            </View>
          </View>
        </View>
      </Animated.View>
    </Animated.View>
  );
}
