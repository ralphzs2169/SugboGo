import { TextInput, TextInputProps, View } from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";

import { theme } from "@/constants/theme";
import InputContainer from "./InputContainer";
import AppText from "../AppText";

interface FormInputProps extends TextInputProps {
  label: string;
  error?: string;
  /** Shown beside the label. */
  rightElement?: React.ReactNode;
  /** Shown inside the input, after its text. */
  endElement?: React.ReactNode;
  required?: boolean;
  helperText?: string;
  minLength?: number;
  showCharacterCount?: boolean;
  InputComponent?: React.ComponentType<TextInputProps>;
}

/**
 * FormInput renders a standard text input within an InputContainer.
 *
 * Supports optional live minimum-length feedback and allows specialized
 * input components, such as BottomSheetTextInput, when needed.
 */
export default function FormInput({
  label,
  error,
  rightElement,
  endElement,
  required = false,
  editable = true,
  helperText,
  minLength,
  showCharacterCount = false,
  value,
  InputComponent = TextInput,
  ...props
}: FormInputProps) {
  const characterCount = value?.trim().length ?? 0;

  const isValid =
    !error && minLength !== undefined && characterCount >= minLength;

  const showCounter = showCharacterCount && minLength !== undefined;

  const feedback = (
    <View className="mt-1 flex-row items-start gap-2">
      {/* Error or helper message */}
      <View className="min-w-0 flex-1">
        {error ? (
          <AppText
            accessibilityLiveRegion="polite"
            className="text-xs font-medium text-text-error"
          >
            {error}
          </AppText>
        ) : helperText ? (
          <AppText className="text-xs text-text-secondary">
            {helperText}
          </AppText>
        ) : null}
      </View>

      {/* Minimum-length counter */}
      {showCounter && (
        <View className="shrink-0 flex-row items-center gap-1">
          {isValid && (
            <View className="h-4 w-4 items-center justify-center rounded-full bg-success">
              <MaterialCommunityIcons
                name="check"
                size={10}
                color={theme.extends.colors.background}
              />
            </View>
          )}

          <AppText
            className={`text-xs ${
              isValid ? "text-success" : "text-text-secondary"
            }`}
          >
            {characterCount}/{minLength}
          </AppText>
        </View>
      )}
    </View>
  );

  return (
    <InputContainer
      label={label}
      error={error}
      rightElement={rightElement}
      required={required}
      editable={editable}
      bottomElement={feedback}
    >
      <InputComponent
        {...props}
        accessibilityLabel={props.accessibilityLabel ?? label}
        accessibilityHint={
          [
            props.accessibilityHint,
            required ? "Required field." : undefined,
            error ? `Error: ${error}` : undefined,
          ]
            .filter(Boolean)
            .join(" ") || undefined
        }
        accessibilityState={{
          ...props.accessibilityState,
          disabled: props.accessibilityState?.disabled || !editable,
        }}
        editable={editable}
        value={value}
        className={`flex-1 py-[14px] font-nunito text-body ${
          editable ? "text-text-primary" : "text-text-secondary"
        }`}
        placeholderTextColor={
          editable
            ? theme.extends.colors.text.tertiary
            : theme.extends.colors.text.disabled
        }
      />
      {endElement}
    </InputContainer>
  );
}
