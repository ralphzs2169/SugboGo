import { MaterialCommunityIcons } from "@expo/vector-icons";
import { View } from "react-native";

/** Mark a landmark the same way on the journey map and in its steps. */
export default function LandmarkIcon({ size }: { size: number }) {
  return (
    <View
      className="items-center justify-center rounded-full border-2 border-white bg-text-primary"
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <MaterialCommunityIcons
        name="office-building"
        size={Math.round(size * 0.57)}
        color="#FFFFFF"
      />
    </View>
  );
}
