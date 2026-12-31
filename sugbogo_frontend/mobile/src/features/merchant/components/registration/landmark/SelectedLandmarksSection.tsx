import { MaterialCommunityIcons } from "@expo/vector-icons";
import type { BottomSheetModal } from "@gorhom/bottom-sheet";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { theme } from "@/constants/theme";
import { MAX_SELECTED_LANDMARKS } from "@/features/merchant/constants/registration/map.constants";
import { formatLandmarkDistance } from "@/features/merchant/utils/landmarkDistance.utils";
import { isDuplicateLandmarkName } from "@/features/merchant/validation/duplicateLandmark";
import AppText from "@/shared/components/AppText";
import type { BusinessLandmark } from "@/shared/types/BusinessLocation.types";
import { presentBottomSheet } from "@/shared/utils/presentBottomSheet.utils";

import RegistrationSection from "../RegistrationSection";
import DisabledSelectionState from "./DisabledSelectionState";
import LandmarksEmptyState from "./LandmarkEmptyState";
import LandmarkRow from "./LandmarkRow";
import LandmarkSheet from "./LandmarkSheet";
import LandmarksLoadFailedState from "./landmark-picker/LandmarksFailedLoadtState";

type RemovedLandmark = {
  landmark: BusinessLandmark;
  index: number;
  /** Pin the landmark belonged to, so moving the pin also ends Undo. */
  pin: string;
};

type SelectedLandmarksSectionProps = {
  selectedLandmarks: BusinessLandmark[];
  /** The business pin, or null before one is confirmed. */
  location: { latitude: number; longitude: number } | null;
  nearbyLandmarksLoadFailed: boolean;
  onRemove: (id: string) => void;
  onRestore: (landmark: BusinessLandmark, index: number) => void;
  onAddCustom: () => void;
  onRetryNearby?: () => void;
  isRetryingNearby?: boolean;
  onDirectionsChange: (id: string, directions: string) => void;
  /** Receives the arrival landmark, or null when none is chosen. */
  onArrivalChange: (id: string | null) => void;
  /** Error about the whole selection, and its scroll target. */
  error?: string;
  errorTarget?: React.ComponentProps<typeof View>;
  /** Directions errors and scroll targets, in landmark order. */
  directionsErrors?: (string | undefined)[];
  directionsErrorTargets?: React.ComponentProps<typeof View>[];
  /**
   * Changes each time saving is blocked only by missing directions, so the
   * sheet that fixes it opens. Leave empty while other errors need attention.
   */
  directionsErrorSignal?: unknown;
  disabled?: boolean;
};

/**
 * Displays the shared landmark selection as short rows with one editing sheet.
 *
 * Its caller owns selection and persistence; this surface only renders and
 * dispatches directions, arrival, removal and custom-picker actions.
 */
export default function SelectedLandmarksSection({
  selectedLandmarks,
  location,
  nearbyLandmarksLoadFailed,
  onRemove,
  onRestore,
  onAddCustom,
  onRetryNearby,
  isRetryingNearby = false,
  onDirectionsChange,
  onArrivalChange,
  error,
  errorTarget,
  directionsErrors = [],
  directionsErrorTargets = [],
  directionsErrorSignal,
  disabled = false,
}: SelectedLandmarksSectionProps) {
  const sheetRef = useRef<BottomSheetModal>(null);
  const removeAfterDismiss = useRef<string | null>(null);
  const presentedSignal = useRef(directionsErrorSignal);
  const [errorSignal, setErrorSignal] = useState(directionsErrorSignal);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [removed, setRemoved] = useState<RemovedLandmark | null>(null);

  const pin = location ? `${location.latitude},${location.longitude}` : "";
  const editingIndex = selectedLandmarks.findIndex(
    (landmark) => landmark.id === editingId,
  );
  const editing = selectedLandmarks[editingIndex];
  const otherArrival = selectedLandmarks.find(
    (landmark) => landmark.is_arrival_point && landmark.id !== editingId,
  );
  const isFull = selectedLandmarks.length >= MAX_SELECTED_LANDMARKS;
  const isAddDisabled = isFull || disabled;
  const canUndo =
    removed !== null &&
    removed.pin === pin &&
    !isFull &&
    !selectedLandmarks.some(({ id }) => id === removed.landmark.id) &&
    !isDuplicateLandmarkName(removed.landmark.name, selectedLandmarks);

  // A blocked save selects the landmark here and presents its sheet below.
  const invalidId =
    selectedLandmarks[directionsErrors.findIndex(Boolean)]?.id ?? null;
  if (errorSignal !== directionsErrorSignal) {
    setErrorSignal(directionsErrorSignal);
    if (directionsErrorSignal && invalidId) setEditingId(invalidId);
  }

  useEffect(() => {
    if (presentedSignal.current === directionsErrorSignal) return;

    presentedSignal.current = directionsErrorSignal;
    if (directionsErrorSignal && invalidId) presentBottomSheet(sheetRef);
  }, [directionsErrorSignal, invalidId]);

  function openLandmark(id: string) {
    setEditingId(id);
    presentBottomSheet(sheetRef);
  }

  function distanceTo(landmark: BusinessLandmark) {
    return location ? formatLandmarkDistance(location, landmark) : undefined;
  }

  function handleSheetDismiss() {
    const id = removeAfterDismiss.current;
    removeAfterDismiss.current = null;

    // Removing after the sheet closes keeps its content steady meanwhile.
    const index = selectedLandmarks.findIndex((landmark) => landmark.id === id);
    if (index < 0 || disabled) return;

    setRemoved({ landmark: selectedLandmarks[index], index, pin });
    onRemove(selectedLandmarks[index].id);
  }

  function undoRemoval() {
    if (!removed || disabled) return;

    onRestore(
      {
        ...removed.landmark,
        // An arrival landmark chosen since the removal keeps its place.
        is_arrival_point:
          removed.landmark.is_arrival_point &&
          !selectedLandmarks.some((landmark) => landmark.is_arrival_point),
      },
      removed.index,
    );
    setRemoved(null);
  }

  return (
    <RegistrationSection
      icon="map-marker-radius-outline"
      title="Help visitors find you (optional)"
      description={
        location
          ? "Nearby landmarks, suggested from your pin. Tap one to add walking directions or mark where jeepney visitors arrive."
          : "Nearby landmarks help visitors recognize your area."
      }
    >
      {!location ? (
        <DisabledSelectionState />
      ) : (
        <>
          {nearbyLandmarksLoadFailed && (
            <LandmarksLoadFailedState
              onRetry={onRetryNearby}
              isRetrying={isRetryingNearby}
            />
          )}

          {/* Selected landmarks */}
          <View {...errorTarget}>
            {selectedLandmarks.length > 0 ? (
              <View
                className={`overflow-hidden rounded-xl border bg-surface ${
                  error ? "border-text-error" : "border-border-primary"
                }`}
              >
                {selectedLandmarks.map((landmark, index) => (
                  <View
                    key={landmark.id}
                    {...directionsErrorTargets[index]}
                    className={
                      index > 0 ? "border-t border-border-primary/60" : ""
                    }
                  >
                    <LandmarkRow
                      landmark={landmark}
                      distance={distanceTo(landmark)}
                      error={directionsErrors[index]}
                      disabled={disabled}
                      onPress={() => openLandmark(landmark.id)}
                    />
                  </View>
                ))}
              </View>
            ) : !nearbyLandmarksLoadFailed ? (
              <LandmarksEmptyState />
            ) : null}
            {error && (
              <AppText
                accessibilityLiveRegion="polite"
                className="mt-1 text-xs font-medium text-text-error"
              >
                {error}
              </AppText>
            )}
          </View>

          {/* Recovery for a landmark removed by mistake, note included */}
          {canUndo && (
            <View
              accessibilityLiveRegion="polite"
              className="mt-2 flex-row items-center rounded-xl bg-surface-muted pl-4 pr-1"
            >
              <AppText
                numberOfLines={1}
                className="min-w-0 flex-1 text-sm text-text-secondary"
              >
                {`${removed.landmark.name} removed`}
              </AppText>
              <Pressable
                onPress={undoRemoval}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={`Undo removal of ${removed.landmark.name}`}
                accessibilityState={{ disabled }}
                className="min-h-12 cursor-pointer justify-center px-3 active:opacity-60 disabled:opacity-40"
              >
                <AppText weight="semibold" className="text-sm text-brand">
                  Undo
                </AppText>
              </Pressable>
            </View>
          )}

          {/* Custom selection and the only landmark count */}
          <View className="mt-2 flex-row items-center justify-between gap-3">
            <Pressable
              onPress={onAddCustom}
              disabled={isAddDisabled}
              accessibilityRole="button"
              accessibilityLabel="Add a landmark"
              accessibilityState={{ disabled: isAddDisabled }}
              className="min-h-12 cursor-pointer flex-row items-center active:opacity-60 disabled:opacity-40"
            >
              <MaterialCommunityIcons
                name="map-marker-plus-outline"
                size={18}
                color={theme.extends.colors.brand}
              />
              <AppText weight="semibold" className="ml-1.5 text-sm text-brand">
                Add a landmark
              </AppText>
            </Pressable>
            <AppText className="shrink text-right text-xs text-text-secondary">
              {isFull
                ? `${MAX_SELECTED_LANDMARKS} of ${MAX_SELECTED_LANDMARKS}. Remove one to add another.`
                : `${selectedLandmarks.length} of ${MAX_SELECTED_LANDMARKS}`}
            </AppText>
          </View>

          <LandmarkSheet
            sheetRef={sheetRef}
            landmark={editing}
            distance={editing && distanceTo(editing)}
            otherArrivalName={otherArrival?.name}
            error={directionsErrors[editingIndex]}
            disabled={disabled}
            onDirectionsChange={(directions) => {
              if (editing) onDirectionsChange(editing.id, directions);
            }}
            onArrivalChange={(isArrival) => {
              if (editing) onArrivalChange(isArrival ? editing.id : null);
            }}
            onRemove={() => {
              removeAfterDismiss.current = editingId;
              sheetRef.current?.dismiss();
            }}
            onDismiss={handleSheetDismiss}
          />
        </>
      )}
    </RegistrationSection>
  );
}
