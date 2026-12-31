import { MaterialCommunityIcons } from "@expo/vector-icons";
import { View } from "react-native";

import { theme } from "@/constants/theme";
import AppText from "@/shared/components/AppText";
import Button from "@/shared/components/Button";

/**
 * Overlay displayed when no business location has
 * been selected yet in the preview map.
 *
 * Holds the only primary action of the step until a location is pinned.
 */
export default function MapPreviewEmptyState({
  onPress,
}: {
  onPress: () => void;
}) {
  return (
    <View
      pointerEvents="box-none"
      className="absolute inset-0 items-center justify-center bg-surface-muted/90 px-6"
    >
      <MaterialCommunityIcons
        name="map-marker-plus-outline"
        size={30}
        color={theme.extends.colors.brand}
        accessible={false}
      />

      <AppText
        weight="semibold"
        className="mt-2 text-center text-base text-text-primary"
      >
        No location yet
      </AppText>

      <AppText className="mt-0.5 text-center text-sm text-text-secondary">
        Pin where customers can find you
      </AppText>

      <Button
        title="Pin your location"
        onPress={onPress}
        rounded="full"
        className="mt-4 min-h-12 px-8 py-3"
      />
    </View>
  );
}
