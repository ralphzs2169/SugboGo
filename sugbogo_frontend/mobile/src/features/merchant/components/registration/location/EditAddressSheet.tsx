import { MaterialCommunityIcons } from "@expo/vector-icons";
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput,
  type BottomSheetBackdropProps,
} from "@gorhom/bottom-sheet";
import { useCallback, useState, type RefObject } from "react";
import {
  Keyboard,
  Pressable,
  View,
  type KeyboardTypeOptions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { theme } from "@/constants/theme";
import AppText from "@/shared/components/AppText";
import Button from "@/shared/components/Button";
import FormInput from "@/shared/components/form/FormInput";
import useBottomSheetBackHandler from "@/shared/hooks/useBottomSheetBackHandler";

import BarangaySelect from "./BarangaySelect";

const SHEET_SNAP_POINTS = ["75%"];

/** A text field of the address. The barangay is always picked from a list. */
export type AddressFieldConfig<Field extends string> = {
  name: Field;
  label: string;
  required?: boolean;
  placeholder?: string;
  maxLength?: number;
  keyboardType?: KeyboardTypeOptions;
  /** Shares its row with the next or previous half-width field. */
  halfWidth?: boolean;
};

type AddressErrors<Field extends string> = Partial<
  Record<Field, string | undefined>
>;

type AddressFormProps<Field extends string> = {
  /** Fields in display order. */
  fields: AddressFieldConfig<Field>[];
  values: Record<Field, string>;
  /** Errors that the page already shows for these values. */
  errors?: AddressErrors<Field>;
  validate: (values: Record<Field, string>) => AddressErrors<Field>;
  /** Adjusts details that depend on the one that was just changed. */
  applyChange?: (
    values: Record<Field, string>,
    field: Field,
    value: string,
  ) => Record<Field, string>;
  /** Receives only the details that differ from `values`. */
  onSave: (changes: Partial<Record<Field, string>>) => void;
};

type EditAddressSheetProps<Field extends string> = AddressFormProps<Field> & {
  sheetRef: RefObject<BottomSheetModal | null>;
};

/**
 * Edits the whole address in one place, without moving the page behind it.
 *
 * Works on its own copy of the address: closing the sheet keeps the previous
 * address, and only a complete address can be saved.
 */
export default function EditAddressSheet<Field extends string>({
  sheetRef,
  onSave,
  ...form
}: EditAddressSheetProps<Field>) {
  const insets = useSafeAreaInsets();
  const backHandler = useBottomSheetBackHandler(sheetRef);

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
    <BottomSheetModal
      ref={sheetRef}
      snapPoints={SHEET_SNAP_POINTS}
      topInset={insets.top}
      enableDynamicSizing={false}
      enablePanDownToClose
      keyboardBehavior="fillParent"
      keyboardBlurBehavior="restore"
      backdropComponent={renderBackdrop}
      onChange={backHandler.onChange}
      onDismiss={backHandler.onDismiss}
      backgroundStyle={{
        backgroundColor: theme.extends.colors.surface,
        borderRadius: 24,
      }}
      handleIndicatorStyle={{
        backgroundColor: theme.extends.colors.text.disabled,
        width: 40,
      }}
    >
      <BottomSheetScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 24,
          paddingBottom: Math.max(insets.bottom, 24),
        }}
      >
        {/* Sheet header */}
        <View className="mb-3 flex-row items-center gap-3">
          <AppText
            weight="bold"
            accessibilityRole="header"
            className="min-w-0 flex-1 text-lg text-text-primary"
          >
            Edit address
          </AppText>
          <Pressable
            onPress={() => sheetRef.current?.dismiss()}
            accessibilityRole="button"
            accessibilityLabel="Close without saving"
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

        <AddressForm
          {...form}
          onSave={(changes) => {
            onSave(changes);
            sheetRef.current?.dismiss();
          }}
        />
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}

/** Mounts with the open sheet, so every opening starts from the saved address. */
function AddressForm<Field extends string>({
  fields,
  values,
  errors: pageErrors = {},
  validate,
  applyChange,
  onSave,
}: AddressFormProps<Field>) {
  const [draft, setDraft] = useState(values);
  const [errors, setErrors] = useState<AddressErrors<Field>>(pageErrors);

  function change(field: Field, value: string) {
    setDraft((current) =>
      applyChange
        ? applyChange(current, field, value)
        : { ...current, [field]: value },
    );
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  function save() {
    const changes: Partial<Record<Field, string>> = {};
    const next = { ...values };
    for (const { name } of fields) {
      const value = draft[name].trim();
      if (value !== values[name].trim()) {
        changes[name] = value;
        next[name] = value;
      }
    }

    const nextErrors = validate(next);
    if (Object.values(nextErrors).some(Boolean)) {
      // The sheet returns to its full view, where every error is visible.
      Keyboard.dismiss();
      setErrors(nextErrors);
      return;
    }
    onSave(changes);
  }

  return (
    <>
      {/* Address fields */}
      <View className="flex-row flex-wrap justify-between">
        {fields.map(({ name, halfWidth, ...input }) => (
          <View key={name} className={halfWidth ? "w-[48%]" : "w-full"}>
            {name === "barangay" ? (
              <BarangaySelect
                value={draft[name]}
                error={errors[name]}
                onChange={(value) => change(name, value)}
              />
            ) : (
              <FormInput
                {...input}
                value={draft[name]}
                error={errors[name]}
                onChangeText={(value) => change(name, value)}
                InputComponent={BottomSheetTextInput}
              />
            )}
          </View>
        ))}
      </View>

      <Button
        title="Save address"
        onPress={save}
        rounded="full"
        className="mt-1 min-h-12 py-3"
      />
    </>
  );
}
