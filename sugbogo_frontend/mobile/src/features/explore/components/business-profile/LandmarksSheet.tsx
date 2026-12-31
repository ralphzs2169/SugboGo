import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
} from "@gorhom/bottom-sheet";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useEffect, useState, type RefObject } from "react";
import {
  BackHandler,
  Pressable,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { theme } from "@/constants/theme";
import AppText from "@/shared/components/AppText";
import type { ExploreBusinessLandmark } from "../../types/exploreBusiness.types";

/** Lists the merchant's landmarks and how to walk to the entrance from each. */
export default function LandmarksSheet({
  sheetRef,
  landmarks,
}: {
  sheetRef: RefObject<BottomSheetModal | null>;
  landmarks: ExploreBusinessLandmark[];
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        sheetRef.current?.dismiss();
        return true;
      },
    );
    return () => subscription.remove();
  }, [isOpen, sheetRef]);

  return (
    <BottomSheetModal
      ref={sheetRef}
      enableDynamicSizing
      maxDynamicContentSize={height * 0.75}
      topInset={insets.top}
      enablePanDownToClose
      onChange={(index) => setIsOpen(index >= 0)}
      onDismiss={() => setIsOpen(false)}
      backgroundStyle={{
        backgroundColor: theme.extends.colors.surface,
        borderRadius: 24,
      }}
      handleIndicatorStyle={{
        backgroundColor: theme.extends.colors.text.tertiary,
        width: 40,
      }}
      backdropComponent={(props) => (
        <BottomSheetBackdrop
          {...props}
          appearsOnIndex={0}
          disappearsOnIndex={-1}
          opacity={0.5}
        />
      )}
    >
      <BottomSheetScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 24,
          paddingBottom: Math.max(insets.bottom, 24) + 8,
        }}
      >
        <View className="flex-row items-center gap-3">
          <AppText
            accessibilityRole="header"
            weight="bold"
            className="min-w-0 flex-1 text-xl text-text-primary"
          >
            Landmarks nearby
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close landmarks"
            onPress={() => sheetRef.current?.dismiss()}
            className="h-12 w-12 cursor-pointer items-center justify-center rounded-full active:bg-surface-muted"
          >
            <MaterialCommunityIcons
              name="close"
              size={22}
              color={theme.extends.colors.text.secondary}
              accessible={false}
            />
          </Pressable>
        </View>

        {landmarks.map(
          ({ name, is_arrival_point, access_directions }, index) => (
            <View
              key={`${name}-${index}`}
              className={`flex-row items-start py-4 ${
                index > 0 ? "border-t border-border-primary/60" : ""
              }`}
            >
              <MaterialCommunityIcons
                name="office-building-outline"
                size={19}
                color={theme.extends.colors.text.secondary}
                accessible={false}
              />
              <View className="ml-3 min-w-0 flex-1">
                <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
                  <AppText
                    weight="semibold"
                    className="shrink text-sm leading-5 text-text-primary"
                  >
                    {name}
                  </AppText>
                  {is_arrival_point && (
                    <View className="rounded-full bg-brand/10 px-2 py-0.5">
                      <AppText
                        weight="semibold"
                        className="text-[10px] text-brand"
                      >
                        Jeepney arrival
                      </AppText>
                    </View>
                  )}
                </View>
                {access_directions.trim() !== "" && (
                  <AppText
                    selectable
                    className="mt-1 text-sm leading-5 text-text-secondary"
                  >
                    {access_directions.trim()}
                  </AppText>
                )}
              </View>
            </View>
          ),
        )}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}
