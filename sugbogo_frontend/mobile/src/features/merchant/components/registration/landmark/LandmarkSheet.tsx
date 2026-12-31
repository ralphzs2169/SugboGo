import { MaterialCommunityIcons } from "@expo/vector-icons";
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  type BottomSheetBackdropProps,
} from "@gorhom/bottom-sheet";
import { useCallback, useState, type RefObject } from "react";
import { Pressable, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { theme } from "@/constants/theme";
import { cleanLandmarkNote } from "@/features/merchant/utils/landmarkNote.utils";
import AppText from "@/shared/components/AppText";
import Button from "@/shared/components/Button";
import useBottomSheetBackHandler from "@/shared/hooks/useBottomSheetBackHandler";
import type { BusinessLandmark } from "@/shared/types/BusinessLocation.types";

import LandmarkNoteField from "./LandmarkNoteField";

const SHEET_SNAP_POINTS = ["75%"];

type LandmarkSheetProps = {
  sheetRef: RefObject<BottomSheetModal | null>;
  /** The landmark being edited, or undefined before one is opened. */
  landmark?: BusinessLandmark;
  distance?: string;
  /** Name of another landmark that visitors currently arrive at. */
  otherArrivalName?: string;
  error?: string;
  disabled?: boolean;
  onDirectionsChange: (directions: string) => void;
  onArrivalChange: (isArrival: boolean) => void;
  onRemove: () => void;
  onDismiss: () => void;
};

/**
 * Edits one landmark: its walking directions, whether jeepney visitors arrive
 * there, and its removal. Changes apply immediately, so closing loses nothing.
 */
export default function LandmarkSheet({
  sheetRef,
  landmark,
  distance,
  otherArrivalName,
  error,
  disabled = false,
  onDirectionsChange,
  onArrivalChange,
  onRemove,
  onDismiss,
}: LandmarkSheetProps) {
  const insets = useSafeAreaInsets();
  const backHandler = useBottomSheetBackHandler(sheetRef);
  const [hasTriedToFinish, setHasTriedToFinish] = useState(false);
  const isArrival = Boolean(landmark?.is_arrival_point);
  const isMissingDirections =
    isArrival && !cleanLandmarkNote(landmark?.access_directions);

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        opacity={0.5}
        pressBehavior="close"
      />
    ),
    [],
  );

  function finish() {
    if (isMissingDirections) {
      setHasTriedToFinish(true);
      return;
    }
    sheetRef.current?.dismiss();
  }

  return (
    <BottomSheetModal
      ref={sheetRef}
      snapPoints={SHEET_SNAP_POINTS}
      topInset={insets.top}
      enableDynamicSizing={false}
      enablePanDownToClose
      keyboardBehavior="fillParent"
      keyboardBlurBehavior="restore"
      backdropComponent={renderBackdrop}
      onChange={backHandler.onChange}
      onDismiss={() => {
        backHandler.onDismiss();
        setHasTriedToFinish(false);
        onDismiss();
      }}
      backgroundStyle={{
        backgroundColor: theme.extends.colors.surface,
        borderRadius: 24,
      }}
      handleIndicatorStyle={{
        backgroundColor: theme.extends.colors.text.disabled,
        width: 40,
      }}
    >
      {landmark && (
        <BottomSheetScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: 24,
            paddingBottom: Math.max(insets.bottom, 24),
          }}
        >
          {/* Landmark identity */}
          <View className="flex-row items-start gap-3">
            <View className="min-w-0 flex-1 pt-2">
              <AppText
                weight="bold"
                accessibilityRole="header"
                className="text-lg text-text-primary"
              >
                {landmark.name}
              </AppText>
              {distance && (
                <AppText className="mt-0.5 text-sm text-text-secondary">
                  {`${distance} from your business`}
                </AppText>
              )}
            </View>
            <Pressable
              onPress={() => sheetRef.current?.dismiss()}
              accessibilityRole="button"
              accessibilityLabel="Close landmark details"
              className="h-12 w-12 cursor-pointer items-center justify-center rounded-full active:bg-surface-muted"
            >
              <MaterialCommunityIcons
                name="close"
                size={23}
                color={theme.extends.colors.text.secondary}
                accessible={false}
              />
            </Pressable>
          </View>

          <LandmarkNoteField
            landmark={landmark}
            disabled={disabled}
            error={
              // Callers may clear an error to an empty string.
              error ||
              (hasTriedToFinish && isMissingDirections
                ? "Enter walking directions."
                : undefined)
            }
            onChange={onDirectionsChange}
          />

          {/* Jeepney arrival sits beside the directions it makes required */}
          <View className="mt-5 flex-row items-center gap-3 border-t border-border-primary/60 pt-4">
            <View className="min-w-0 flex-1">
              <AppText weight="semibold" className="text-sm text-text-primary">
                Jeepney visitors arrive here
              </AppText>
              <AppText className="mt-0.5 text-xs leading-5 text-text-secondary">
                {isArrival
                  ? "Your directions will show in the jeepney guide."
                  : otherArrivalName
                    ? `Replaces ${otherArrivalName} as the arrival landmark.`
                    : "Turn on if jeepneys can't get close to your entrance."}
              </AppText>
            </View>
            <Switch
              value={isArrival}
              onValueChange={onArrivalChange}
              disabled={disabled}
              accessibilityRole="switch"
              accessibilityLabel="Jeepney visitors arrive here"
              accessibilityHint="Makes the walking directions required."
              accessibilityState={{ checked: isArrival, disabled }}
              trackColor={{
                false: theme.extends.colors.surfaceMutedStrong,
                true: theme.extends.colors.brand,
              }}
              thumbColor={theme.extends.colors.surface}
            />
          </View>

          {/* Sheet actions */}
          <Button
            title="Done"
            onPress={finish}
            rounded="full"
            className="mt-5 min-h-12 py-3"
          />
          <Pressable
            onPress={onRemove}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={`Remove landmark ${landmark.name}`}
            accessibilityState={{ disabled }}
            className="mt-2 min-h-12 cursor-pointer items-center justify-center self-center px-4 active:opacity-60 disabled:opacity-40"
          >
            <AppText weight="semibold" className="text-sm text-text-error">
              Remove landmark
            </AppText>
          </Pressable>
        </BottomSheetScrollView>
      )}
    </BottomSheetModal>
  );
}
