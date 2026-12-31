import { MaterialCommunityIcons } from "@expo/vector-icons";
import { ActivityIndicator, Pressable } from "react-native";

import { theme } from "@/constants/theme";
import AppText from "@/shared/components/AppText";
import { shadows } from "@/shared/styles/shadows";

type CurrentLocationButtonProps = {
  isLocating: boolean;
  disabled: boolean;
  onPress: () => void;
};

/** Floats above the picker map to pin the place the merchant is standing. */
export default function CurrentLocationButton({
  isLocating,
  disabled,
  onPress,
}: CurrentLocationButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || isLocating}
      accessibilityRole="button"
      accessibilityLabel="Use my current location"
      accessibilityState={{
        disabled: disabled || isLocating,
        busy: isLocating,
      }}
      className="absolute bottom-10 min-h-12 cursor-pointer flex-row items-center self-center rounded-full border border-border-primary bg-surface px-5 active:bg-surface-secondary"
      style={shadows.floating}
    >
      {isLocating ? (
        <ActivityIndicator size="small" color={theme.extends.colors.brand} />
      ) : (
        <MaterialCommunityIcons
          name="crosshairs-gps"
          size={18}
          color={theme.extends.colors.brand}
          accessible={false}
        />
      )}
      <AppText weight="semibold" className="ml-2 text-sm text-brand">
        Use my current location
      </AppText>
    </Pressable>
  );
}
