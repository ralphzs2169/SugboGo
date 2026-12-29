import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Pressable, View } from "react-native";

import { theme } from "@/constants/theme";
import { MAX_SELECTED_LANDMARKS } from "@/features/merchant/constants/registration/map.constants";
import AppText from "@/shared/components/AppText";
import type { BusinessLandmark } from "@/shared/types/BusinessLocation.types";

import RegistrationSection from "../RegistrationSection";
import CapacityHint from "./CapacityHint";
import DisabledSelectionState from "./DisabledSelectionState";
import LandmarkCard from "./LandmarkCard";
import LandmarkNoteField from "./LandmarkNoteField";
import LandmarksEmptyState from "./LandmarkEmptyState";
import LandmarksLoadFailedState from "./landmark-picker/LandmarksFailedLoadtState";

/**
 * Displays the shared Registration-style landmark selection surface.
 *
 * Its caller owns selection and persistence; this surface only renders and
 * dispatches landmark removal and custom-picker actions.
 */
export default function SelectedLandmarksSection({
  title = "Nearby Landmarks",
  selectedLandmarks,
  hasSelectedLocation,
  nearbyLandmarksLoadFailed,
  onRemove,
  onAddCustom,
  onRetryNearby,
  isRetryingNearby = false,
  onDirectionsChange,
  directionsErrors = [],
  directionsErrorTargets = [],
  disabled = false,
}: {
  title?: string;
  selectedLandmarks: BusinessLandmark[];
  hasSelectedLocation: boolean;
  nearbyLandmarksLoadFailed: boolean;
  onRemove: (id: string) => void;
  onAddCustom: () => void;
  onRetryNearby?: () => void;
  isRetryingNearby?: boolean;
  onDirectionsChange: (id: string, directions: string) => void;
  /** Note errors and scroll targets, in landmark order. */
  directionsErrors?: (string | undefined)[];
  directionsErrorTargets?: React.ComponentProps<typeof View>[];
  disabled?: boolean;
}) {
  const remainingLandmarks = MAX_SELECTED_LANDMARKS - selectedLandmarks.length;

  const hasReachedLandmarkLimit =
    selectedLandmarks.length >= MAX_SELECTED_LANDMARKS;

  return (
    <RegistrationSection
      icon="map-marker-radius-outline"
      title={title}
      description="Suggested automatically after you pin your location. You can remove them and add your own."
    >
      {/* Landmark selection state */}
      {!hasSelectedLocation ? (
        <DisabledSelectionState />
      ) : (
        <>
          {nearbyLandmarksLoadFailed && (
            <LandmarksLoadFailedState
              onRetry={onRetryNearby}
              isRetrying={isRetryingNearby}
            />
          )}
          {selectedLandmarks.length > 0 ? (
            <View className="gap-2">
              <AppText className="text-sm leading-5 text-text-secondary">
                Tell visitors how to walk from each landmark to your entrance.
              </AppText>
              {selectedLandmarks.map((landmark, index) => (
                <View key={landmark.id} {...directionsErrorTargets[index]}>
                  <LandmarkCard landmark={landmark} onRemove={onRemove}>
                    <LandmarkNoteField
                      landmark={landmark}
                      disabled={disabled}
                      error={directionsErrors[index]}
                      onChange={(directions) =>
                        onDirectionsChange(landmark.id, directions)
                      }
                    />
                  </LandmarkCard>
                </View>
              ))}
            </View>
          ) : !nearbyLandmarksLoadFailed ? (
            <LandmarksEmptyState />
          ) : null}
        </>
      )}

      {/* Landmark capacity and custom selection */}
      {hasSelectedLocation && (
        <>
          <CapacityHint
            remaining={remainingLandmarks}
            max={MAX_SELECTED_LANDMARKS}
          />

          <View className="mt-4 items-center">
            <Pressable
              onPress={onAddCustom}
              disabled={hasReachedLandmarkLimit}
              accessibilityRole="button"
              accessibilityLabel="Add custom landmark"
              accessibilityState={{
                disabled: hasReachedLandmarkLimit,
              }}
              className="min-h-11 cursor-pointer flex-row items-center justify-center rounded-lg px-2 active:opacity-60 disabled:opacity-40"
            >
              <MaterialCommunityIcons
                name="map-marker-plus-outline"
                size={18}
                color={theme.extends.colors.brand}
              />

              <AppText weight="semibold" className="ml-1.5 text-sm text-brand">
                Add custom landmark
              </AppText>

              <MaterialCommunityIcons
                name="chevron-right"
                size={18}
                color={theme.extends.colors.brand}
              />
            </Pressable>
          </View>
        </>
      )}

      {/* Selection count */}
      <AppText
        weight="medium"
        className="mt-3 text-center text-xs text-text-secondary"
      >
        Selected: {selectedLandmarks.length} / {MAX_SELECTED_LANDMARKS}
      </AppText>
    </RegistrationSection>
  );
}
