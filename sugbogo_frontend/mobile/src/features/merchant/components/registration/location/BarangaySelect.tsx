import { MaterialCommunityIcons } from "@expo/vector-icons";
import {
  BottomSheetBackdrop,
  BottomSheetFlatList,
  BottomSheetModal,
  BottomSheetTextInput,
  type BottomSheetBackdropProps,
} from "@gorhom/bottom-sheet";
import { useCallback, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { theme } from "@/constants/theme";
import AppText from "@/shared/components/AppText";
import FormSelect from "@/shared/components/form/FormSelect";
import useBottomSheetBackHandler from "@/shared/hooks/useBottomSheetBackHandler";
import { presentBottomSheet } from "@/shared/utils/presentBottomSheet.utils";
import {
  getBarangayLocalName,
  isCebuCityBarangay,
  searchCebuCityBarangays,
} from "../../../utils/cebuCityBarangays";

type Props = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  error?: string;
};

/**
 * Selects one official Cebu City barangay in a searchable, keyboard-aware sheet.
 * Selection never moves the confirmed map pin.
 */
export default function BarangaySelect({
  value,
  onChange,
  disabled,
  error,
}: Props) {
  const sheetRef = useRef<BottomSheetModal>(null);
  const insets = useSafeAreaInsets();
  const backHandler = useBottomSheetBackHandler(sheetRef);
  const [query, setQuery] = useState("");
  const options = searchCebuCityBarangays(query);
  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        opacity={0.5}
        pressBehavior="close"
      />
    ),
    [],
  );

  return (
    <>
      {/* Required address selection */}
      <FormSelect
        label="Barangay"
        required
        value={isCebuCityBarangay(value) ? value : undefined}
        placeholder={
          disabled ? "Select a location first" : "Select a Cebu City barangay"
        }
        error={error}
        disabled={disabled}
        onPress={() => {
          setQuery("");
          presentBottomSheet(sheetRef);
        }}
      />
      <AppText className="-mt-4 mb-5 text-xs leading-5 text-text-secondary">
        {isCebuCityBarangay(value)
          ? "Check that this matches your pinned location."
          : "Select the barangay for your pinned location."}
      </AppText>

      {/* Search and official options */}
      <BottomSheetModal
        ref={sheetRef}
        // Opens on top of the address sheet when it is used inside it.
        stackBehavior="push"
        snapPoints={["80%"]}
        topInset={insets.top}
        enableDynamicSizing={false}
        enablePanDownToClose
        keyboardBehavior="interactive"
        keyboardBlurBehavior="restore"
        android_keyboardInputMode="adjustResize"
        backdropComponent={renderBackdrop}
        onChange={backHandler.onChange}
        onDismiss={() => {
          backHandler.onDismiss();
          setQuery("");
        }}
        backgroundStyle={{
          backgroundColor: theme.extends.colors.surface,
          borderRadius: 24,
        }}
        handleIndicatorStyle={{
          backgroundColor: theme.extends.colors.text.disabled,
          width: 40,
        }}
      >
        <View className="px-6 pb-3">
          <View className="flex-row items-center justify-between gap-3">
            <AppText
              weight="bold"
              accessibilityRole="header"
              className="min-w-0 flex-1 text-lg text-text-primary"
            >
              Select barangay
            </AppText>
            <Pressable
              onPress={() => sheetRef.current?.dismiss()}
              accessibilityRole="button"
              accessibilityLabel="Close barangay selection"
              className="h-12 w-12 cursor-pointer items-center justify-center rounded-full active:bg-surface-muted"
            >
              <MaterialCommunityIcons
                name="close"
                size={23}
                color={theme.extends.colors.text.secondary}
                accessible={false}
              />
            </Pressable>
          </View>
          <BottomSheetTextInput
            value={query}
            onChangeText={setQuery}
            accessibilityLabel="Search Cebu City barangays"
            placeholder="Search barangays"
            placeholderTextColor={theme.extends.colors.text.secondary}
            autoCorrect={false}
            className="mt-2 min-h-12 rounded-xl border border-border-primary px-4 py-3 text-base text-text-primary"
          />
        </View>
        <BottomSheetFlatList
          accessibilityRole="radiogroup"
          accessibilityLabel="Cebu City barangays"
          data={options}
          keyExtractor={(item: { name: string; psgc_code: string }) =>
            item.psgc_code
          }
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: 24,
            paddingBottom: Math.max(insets.bottom, 32),
          }}
          renderItem={({
            item,
          }: {
            item: { name: string; psgc_code: string };
          }) => (
            <Pressable
              accessibilityRole="radio"
              accessibilityLabel={item.name}
              accessibilityState={{
                checked: value === item.name,
                disabled: Boolean(disabled),
              }}
              disabled={disabled}
              className="min-h-14 cursor-pointer flex-row items-center gap-3 border-b border-border-primary/60 py-3 active:opacity-70"
              onPress={() => {
                onChange(item.name);
                sheetRef.current?.dismiss();
              }}
            >
              <View className="min-w-0 flex-1">
                <AppText
                  weight={value === item.name ? "semibold" : "medium"}
                  className={`text-base ${value === item.name ? "text-brand" : "text-text-primary"}`}
                >
                  {item.name}
                </AppText>
                {getBarangayLocalName(item.name) ? (
                  <AppText className="text-xs text-text-secondary">
                    Also called {getBarangayLocalName(item.name)}
                  </AppText>
                ) : null}
              </View>
              <MaterialCommunityIcons
                name={
                  value === item.name ? "radiobox-marked" : "radiobox-blank"
                }
                size={22}
                color={
                  value === item.name
                    ? theme.extends.colors.brand
                    : theme.extends.colors.text.secondary
                }
                accessible={false}
              />
            </Pressable>
          )}
          ListEmptyComponent={
            <AppText className="py-5 text-sm text-text-secondary">
              No matching barangays. Try another name.
            </AppText>
          }
        />
      </BottomSheetModal>
    </>
  );
}
