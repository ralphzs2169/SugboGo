import { MaterialCommunityIcons } from "@expo/vector-icons";
import type { BottomSheetModal } from "@gorhom/bottom-sheet";
import { useImperativeHandle, useRef, useState, type RefObject } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";

import { theme } from "@/constants/theme";
import { useAuthStore } from "@/features/auth/store/auth.store";
import AppText from "@/shared/components/AppText";
import FormInput from "@/shared/components/form/FormInput";
import { presentBottomSheet } from "@/shared/utils/presentBottomSheet.utils";

import type { BusinessEmailTarget } from "../api/businessEmail.service";
import useBusinessEmailCode from "../hooks/useBusinessEmailCode";
import {
  isBusinessEmailVerified,
  normalizeBusinessEmail,
} from "../utils/businessEmail.utils";
import BusinessEmailCodeSheet from "./BusinessEmailCodeSheet";

export type BusinessEmailFieldHandle = {
  /** Ask the merchant to verify, then continue once they do or choose to wait. */
  askBeforeContinuing: (onContinue: () => void) => void;
};

type Props = {
  target: BusinessEmailTarget;
  value: string;
  onChangeText: (value: string) => void;
  onBlur?: () => void;
  /** The address the server accepted a code for, if any. */
  verifiedEmail: string | null;
  onVerified: (email: string) => void;
  error?: string;
  editable?: boolean;
  handleRef?: RefObject<BusinessEmailFieldHandle | null>;
};

/**
 * Collects the public business email and proves it with an emailed code.
 *
 * The code is entered in a sheet that belongs to one address, so the merchant
 * always verifies exactly what explorers will see.
 */
export default function BusinessEmailField({
  target,
  value,
  onChangeText,
  onBlur,
  verifiedEmail,
  onVerified,
  error,
  editable = true,
  handleRef,
}: Props) {
  const accountEmail = useAuthStore((state) => state.user?.email);
  const sheetRef = useRef<BottomSheetModal | null>(null);
  const continueAction = useRef<(() => void) | null>(null);
  const [stage, setStage] = useState<"ask" | "code">("code");
  const [isContinuing, setIsContinuing] = useState(false);

  const email = normalizeBusinessEmail(value);
  const isVerified = isBusinessEmailVerified(value, verifiedEmail);
  const isAccountEmail =
    Boolean(accountEmail) && normalizeBusinessEmail(accountEmail!) === email;

  /** Close the sheet, then move on when the merchant was leaving this step. */
  function finish() {
    const onContinue = continueAction.current;
    continueAction.current = null;
    sheetRef.current?.dismiss();
    onContinue?.();
  }

  const emailCode = useBusinessEmailCode({
    target,
    email,
    onVerified: (address) => {
      onVerified(address);
      finish();
    },
  });

  useImperativeHandle(handleRef, () => ({
    askBeforeContinuing: (onContinue) => {
      emailCode.reset();
      continueAction.current = onContinue;
      setIsContinuing(true);
      setStage("ask");
      presentBottomSheet(sheetRef);
    },
  }));

  function handleChange(next: string) {
    emailCode.reset();
    onChangeText(next);
  }

  async function handleVerify() {
    if (await emailCode.open()) {
      setStage("code");
      presentBottomSheet(sheetRef);
    }
  }

  function handleUseAccountEmail() {
    handleChange(accountEmail!);
    // On a live listing this would change the public email without a second tap.
    if (target === "application") {
      void emailCode
        .send(normalizeBusinessEmail(accountEmail!))
        .then((opened) => {
          if (!opened) return;
          setStage("code");
          presentBottomSheet(sheetRef);
        });
    }
  }

  const canEdit = editable && emailCode.pending === null;
  const isSending = emailCode.pending === "send";

  return (
    <View>
      <FormInput
        label="Business Email"
        required
        placeholder="business@example.com"
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        helperText={
          isVerified && isAccountEmail
            ? "You already confirmed this email for your account. Explorers will see it on your business profile."
            : "Explorers will see this email on your business profile."
        }
        value={value}
        editable={canEdit}
        onChangeText={handleChange}
        onBlur={onBlur}
        error={emailCode.fieldError ?? error}
        endElement={
          isVerified ? (
            <View
              accessibilityLiveRegion="polite"
              className="ml-2 flex-row items-center gap-1"
            >
              <MaterialCommunityIcons
                name="check-circle"
                size={16}
                color={theme.extends.colors.success}
              />
              <AppText weight="semibold" className="text-sm text-success">
                Verified
              </AppText>
            </View>
          ) : isSending ? (
            <View
              accessibilityLabel="Sending a code"
              className="ml-2 w-12 items-center justify-center"
            >
              <ActivityIndicator
                size="small"
                color={theme.extends.colors.brand}
              />
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Verify business email"
              accessibilityState={{ disabled: !canEdit }}
              disabled={!canEdit}
              onPress={() => void handleVerify()}
              hitSlop={8}
              className="ml-2 min-h-12 cursor-pointer justify-center active:opacity-70"
            >
              <AppText weight="bold" className="text-sm text-brand">
                Verify
              </AppText>
            </Pressable>
          )
        }
      />

      {canEdit && accountEmail && !isAccountEmail && (
        <Pressable
          accessibilityRole="button"
          onPress={handleUseAccountEmail}
          hitSlop={8}
          className="-mt-3 mb-5 cursor-pointer self-start active:opacity-70"
        >
          <AppText weight="semibold" className="text-sm text-brand">
            Use my account email
          </AppText>
        </Pressable>
      )}

      <BusinessEmailCodeSheet
        sheetRef={sheetRef}
        email={email}
        stage={stage}
        emailCode={emailCode}
        onSend={() => {
          void emailCode.open().then((opened) => {
            if (opened) setStage("code");
          });
        }}
        onChangeEmail={() => sheetRef.current?.dismiss()}
        onLater={isContinuing ? finish : undefined}
        onDismiss={() => {
          continueAction.current = null;
          setIsContinuing(false);
        }}
      />
    </View>
  );
}
