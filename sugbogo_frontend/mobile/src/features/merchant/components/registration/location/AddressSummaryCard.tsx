import { MaterialCommunityIcons } from "@expo/vector-icons";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { theme } from "@/constants/theme";
import AppText from "@/shared/components/AppText";

type AddressSummaryCardProps = {
  /** Street, building or full address. */
  address: string;
  barangay: string;
  city: string;
  province: string;
  disabled?: boolean;
  onEdit: () => void;
  /** Fields for the details that still need attention, if any. */
  children?: ReactNode;
};

/**
 * Summarizes the business address, with one action to edit it.
 *
 * Names the barangay explicitly, because it is the detected detail that most
 * often needs correcting. Missing details are asked for inside the card, so
 * they clearly belong to this address.
 */
export default function AddressSummaryCard({
  address,
  barangay,
  city,
  province,
  disabled = false,
  onEdit,
  children,
}: AddressSummaryCardProps) {
  const area = [city, province].map((part) => part.trim()).filter(Boolean);
  const details = [
    barangay.trim() && `Barangay ${barangay.trim()}`,
    area.join(", "),
  ].filter(Boolean);

  return (
    <View className="mb-2 rounded-xl border border-border-primary bg-surface">
      <View className="flex-row items-center py-2 pl-4 pr-1">
        <MaterialCommunityIcons
          name="home-map-marker"
          size={22}
          color={theme.extends.colors.text.secondary}
          accessible={false}
        />

        {/* Detected or edited address */}
        <View className="ml-3 min-w-0 flex-1 py-1">
          <AppText
            weight={address.trim() ? "semibold" : "regular"}
            className={`text-sm leading-5 ${
              address.trim() ? "text-text-primary" : "text-text-secondary"
            }`}
          >
            {address.trim() || "No street address yet"}
          </AppText>
          {details.length > 0 && (
            <AppText className="mt-0.5 text-xs leading-5 text-text-secondary">
              {details.join(" · ")}
            </AppText>
          )}
        </View>

        <Pressable
          onPress={onEdit}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel="Edit address"
          accessibilityState={{ disabled }}
          className="min-h-12 cursor-pointer justify-center px-4 active:opacity-60 disabled:opacity-40"
        >
          <AppText weight="semibold" className="text-sm text-brand">
            Edit
          </AppText>
        </Pressable>
      </View>

      {/* Missing details */}
      {children && (
        <View className="border-t border-border-primary/60 px-4 pt-4">
          {children}
        </View>
      )}
    </View>
  );
}
