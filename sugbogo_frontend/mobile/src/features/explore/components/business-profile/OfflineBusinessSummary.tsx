import { MaterialCommunityIcons } from "@expo/vector-icons";
import { View } from "react-native";

import { theme } from "@/constants/theme";
import type { OfflineBusinessSnapshot } from "@/features/offline-pockets/validation/offlineBusinessSnapshot";
import AppText from "@/shared/components/AppText";
import SpecialtyTagChip from "@/shared/components/SpecialtyTagChip";
import WarningNote from "@/shared/components/WarningNote";

import useBusinessHours from "../../hooks/useBusinessHours";
import BusinessProfileQuickInfo from "./BusinessProfileQuickInfo";

/** Says whether the business should be open by its saved hours, and how old the copy is. */
export default function OfflineBusinessSummary({
  snapshot,
  isUnavailable,
}: {
  snapshot: OfflineBusinessSnapshot;
  /** The business was confirmed to be no longer listed. */
  isUnavailable: boolean;
}) {
  const { operating_hours, specialty_tags } = snapshot.business;
  const hours = useBusinessHours(operating_hours, !isUnavailable);
  const [statusLabel, ...statusDetail] = hours.label.split(" · ");
  const savedAt = new Date(snapshot.fetchedAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  return (
    <View>
      <BusinessProfileQuickInfo
        reviewCount={null}
        statusLabel={statusLabel}
        statusDetail={statusDetail.join(" · ")}
        isOpenNow={
          isUnavailable || hours.status === "unavailable" ? null : hours.isOpen
        }
        distance={null}
        unavailable={isUnavailable}
      />
      <View className="mt-2 flex-row items-center gap-1.5">
        <MaterialCommunityIcons
          name="cloud-off-outline"
          size={15}
          color={theme.extends.colors.text.secondary}
          accessible={false}
        />
        <AppText className="shrink text-xs text-text-secondary">
          Offline copy · Saved {savedAt}
        </AppText>
      </View>
      {isUnavailable && (
        <View className="mt-3">
          <WarningNote>
            This place is not listed right now. Check that it is open before you
            go.
          </WarningNote>
        </View>
      )}
      {specialty_tags.length > 0 && (
        <View className="mt-3 flex-row flex-wrap gap-2">
          {specialty_tags.map((tag) => (
            <SpecialtyTagChip key={tag.id} tag={tag} size="small" showIcon />
          ))}
        </View>
      )}
    </View>
  );
}
