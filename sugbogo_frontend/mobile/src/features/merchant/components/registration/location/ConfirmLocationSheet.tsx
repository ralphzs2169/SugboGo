import { MaterialCommunityIcons } from "@expo/vector-icons";
import { ActivityIndicator, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { theme } from "@/constants/theme";
import AppText from "@/shared/components/AppText";
import Button from "@/shared/components/Button";
import { shadows } from "@/shared/styles/shadows";

/**
 * What is known about the spot under the pin.
 *
 * `unchecked` still needs an address lookup, and `unavailable` means that the
 * lookup failed, so both offer a check instead of a confirmation.
 */
export type PinStatus =
  "none" | "unchecked" | "checking" | "ready" | "outside" | "unavailable";

type ConfirmLocationSheetProps = {
  status: PinStatus;
  address: string;
  /** Whether the map is still moving, so the final spot is not known yet. */
  isMoving: boolean;
  isConfirming: boolean;
  onCheck: () => void;
  onConfirm: () => void;
};

const TITLES: Record<Exclude<PinStatus, "checking" | "ready">, string> = {
  none: "Place the pin on your entrance",
  unchecked: "Is the pin on your entrance?",
  outside: "Outside the service area",
  unavailable: "Couldn't check this location",
};

const MESSAGES: Record<PinStatus, string> = {
  none: "Move the map, search, or use your current location.",
  unchecked: "Check the address here before you confirm.",
  checking: "Move the map to adjust.",
  ready: "Move the map to adjust.",
  outside:
    "This location is outside SugboGo's current business service area in Cebu City.",
  unavailable:
    "We couldn't verify this location's service area. Check your connection, then try again.",
};

/**
 * Describes the pinned spot below the map and offers the one next action.
 *
 * Confirmation stays unavailable until the address of the current spot has
 * been checked and is inside the service area.
 */
export default function ConfirmLocationSheet({
  status,
  address,
  isMoving,
  isConfirming,
  onCheck,
  onConfirm,
}: ConfirmLocationSheetProps) {
  const insets = useSafeAreaInsets();
  const needsCheck = status === "unchecked" || status === "unavailable";
  const hasProblem = status === "outside" || status === "unavailable";

  return (
    <View
      className="-mt-6 rounded-t-3xl border-t border-border-primary bg-surface px-screen-x pt-5"
      style={[shadows.docked, { paddingBottom: Math.max(insets.bottom, 12) }]}
    >
      {/* Pinned spot; a fixed minimum height keeps the map from resizing */}
      <View
        accessibilityLiveRegion="polite"
        className="min-h-[72px] flex-row items-start"
      >
        <MaterialCommunityIcons
          name={hasProblem ? "alert-circle-outline" : "map-marker"}
          size={21}
          color={
            hasProblem
              ? theme.extends.colors.error
              : theme.extends.colors.text.secondary
          }
          accessible={false}
        />

        <View className="ml-3 min-w-0 flex-1">
          {status === "checking" ? (
            <View className="flex-row items-center">
              <ActivityIndicator
                size="small"
                color={theme.extends.colors.brand}
              />
              <AppText className="ml-2 text-base text-text-secondary">
                Finding this address…
              </AppText>
            </View>
          ) : (
            <AppText
              weight="bold"
              className="text-base leading-5 text-text-primary"
              numberOfLines={2}
            >
              {status === "ready"
                ? address.trim() || "Address unavailable"
                : TITLES[status]}
            </AppText>
          )}

          <AppText
            className={`mt-1 text-sm leading-5 ${
              hasProblem ? "text-text-error" : "text-text-secondary"
            }`}
          >
            {MESSAGES[status]}
          </AppText>
        </View>
      </View>

      {/* Next action */}
      <Button
        title={
          status === "unavailable"
            ? "Try again"
            : needsCheck
              ? "Check this location"
              : "Confirm business location"
        }
        onPress={needsCheck ? onCheck : onConfirm}
        loading={isConfirming}
        disabled={
          isMoving || isConfirming || !(needsCheck || status === "ready")
        }
        rounded="full"
        className="mt-3 py-3.5"
      />
    </View>
  );
}
