import { MaterialCommunityIcons } from "@expo/vector-icons";
import { View } from "react-native";

import { theme } from "@/constants/theme";
import AppText from "@/shared/components/AppText";

/** Shows one short warning above content that is still usable. */
export default function WarningNote({ children }: { children: string }) {
  return (
    <View className="flex-row items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5">
      <MaterialCommunityIcons
        name="alert-outline"
        size={18}
        color={theme.extends.colors.brand}
        accessible={false}
      />
      <AppText className="min-w-0 flex-1 text-xs leading-5 text-text-primary">
        {children}
      </AppText>
    </View>
  );
}
