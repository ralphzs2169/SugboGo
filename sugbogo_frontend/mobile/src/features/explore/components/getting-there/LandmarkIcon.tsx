import { MaterialCommunityIcons } from "@expo/vector-icons";
import { View } from "react-native";

import { theme } from "@/constants/theme";

/** Mark a landmark the same way on the journey map and in its steps. */
export default function LandmarkIcon({
  size,
  quiet = false,
}: {
  size: number;
  /** Keep a landmark that the ride only passes behind the stops and the route. */
  quiet?: boolean;
}) {
  return (
    <View
      className={`items-center justify-center rounded-full ${quiet ? "border border-border-secondary bg-surface" : "border-2 border-white bg-text-primary"}`}
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <MaterialCommunityIcons
        name="office-building"
        size={Math.round(size * 0.57)}
        color={quiet ? theme.extends.colors.text.secondary : "#FFFFFF"}
      />
    </View>
  );
}
