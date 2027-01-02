import { MaterialCommunityIcons } from "@expo/vector-icons";
import { View } from "react-native";
import AppText from "@/shared/components/AppText";
import { MERCHANT_PLUS_BENEFITS } from "../../constants/merchantPlusBenefits";

/**
 * Brand orange (#F27F0D) shades used for icon tiles. The icon shade is the
 * same hue darkened for contrast, and the tile is a light tint of the brand.
 * Set through `style` because `bg-brand/10` style opacity classes do not
 * render in this app's NativeWind setup.
 */
const ICON_COLOR = "#B85F08";
const ICON_TILE = "#FEF1E2";

/** Lists every available benefit in a grouped offer section. */
export default function MerchantPlusFeatures() {
  return (
    <View className="rounded-2xl border border-border-primary bg-surface px-4">
      {MERCHANT_PLUS_BENEFITS.map((feature, index) => (
        <View
          key={feature.id}
          className={`flex-row items-center gap-3 py-3 ${index > 0 ? "border-t border-border-primary" : ""}`}
        >
          <View
            className="h-10 w-10 shrink-0 items-center justify-center rounded-btn"
            style={{ backgroundColor: ICON_TILE }}
          >
            <MaterialCommunityIcons
              name={feature.icon}
              size={22}
              color={ICON_COLOR}
              accessible={false}
            />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <AppText weight="extrabold" className="text-sm text-text-primary">
              {feature.title}
            </AppText>
            <AppText className="text-small leading-4 text-text-secondary">
              {feature.detail}
            </AppText>
          </View>
        </View>
      ))}
    </View>
  );
}
