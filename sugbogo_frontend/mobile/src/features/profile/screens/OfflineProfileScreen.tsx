import { MaterialCommunityIcons } from "@expo/vector-icons";
import { router } from "expo-router";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { theme } from "@/constants/theme";
import useReconnect from "@/features/offline-routes/hooks/useReconnect";
import { useOfflineAccessStore } from "@/features/offline-routes/stores/offlineAccess.store";
import AppText from "@/shared/components/AppText";
import Button from "@/shared/components/Button";
import { useTabBarSpacing } from "@/shared/hooks/useTabBarSpacing";
import useNavigationAction from "@/shared/hooks/useNavigationAction";

import ProfileMenuItem from "../components/ProfileMenuItem";
import ProfileMenuSection from "../components/ProfileMenuSection";

/** Offers what is saved on this phone while the account waits for a connection. */
export default function OfflineProfileScreen() {
  const navigate = useNavigationAction();
  const reconnect = useReconnect();
  const bottomSpacing = useTabBarSpacing();
  const hasDownloads = useOfflineAccessStore((state) => state.ownerId !== null);

  return (
    <SafeAreaView
      edges={["top", "left", "right"]}
      className="flex-1 bg-background"
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: bottomSpacing }}
      >
        {/* The account itself is never shown without a verified session */}
        <View className="items-center bg-surface px-8 pb-6 pt-8">
          <MaterialCommunityIcons
            name="cloud-off-outline"
            size={32}
            color={theme.extends.colors.text.tertiary}
            accessible={false}
          />
          <AppText
            accessibilityRole="header"
            weight="bold"
            className="mt-3 text-center text-lg text-text-primary"
          >
            {"You're offline"}
          </AppText>
          <AppText className="mt-1 text-center text-sm leading-5 text-text-secondary">
            Connect to the internet to see your profile and account settings.
          </AppText>
          <Button
            title="Try again"
            variant="soft"
            rounded="full"
            size="sm"
            className="mt-4 min-h-12 px-6"
            onPress={reconnect}
          />
        </View>

        {hasDownloads && (
          <ProfileMenuSection title="On this phone">
            <ProfileMenuItem
              title="Saved businesses"
              icon="storefront-outline"
              onPress={() => navigate(() => router.push("/offline-pockets"))}
            />
            <ProfileMenuItem
              title="Saved journeys"
              icon="bus"
              onPress={() => navigate(() => router.push("/offline-routes"))}
            />
            <ProfileMenuItem
              title="Offline Storage"
              icon="database-outline"
              onPress={() => navigate(() => router.push("/offline-storage"))}
            />
          </ProfileMenuSection>
        )}

        <ProfileMenuSection title="Settings & Support">
          <ProfileMenuItem
            title="Account Settings"
            icon="account-cog-outline"
            onPress={() => undefined}
            disabled
          />
          <ProfileMenuItem
            title="FAQs"
            icon="help-circle-outline"
            onPress={() => navigate(() => router.push("/faqs"))}
          />
        </ProfileMenuSection>
      </ScrollView>
    </SafeAreaView>
  );
}
