import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput,
} from "@gorhom/bottom-sheet";
import type { RefObject } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { theme } from "@/constants/theme";
import AppText from "@/shared/components/AppText";
import Button from "@/shared/components/Button";
import useBottomSheetBackHandler from "@/shared/hooks/useBottomSheetBackHandler";

import type useBusinessEmailCode from "../hooks/useBusinessEmailCode";

const DIGITS = [0, 1, 2, 3, 4, 5];

type Props = {
  sheetRef: RefObject<BottomSheetModal | null>;
  email: string;
  /** Asks before sending when the merchant tried to continue without verifying. */
  stage: "ask" | "code";
  emailCode: ReturnType<typeof useBusinessEmailCode>;
  onSend: () => void;
  onChangeEmail: () => void;
  /** Offered only when the merchant was continuing to the next step. */
  onLater?: () => void;
  onDismiss: () => void;
};

function formatWait(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function TextAction({
  title,
  onPress,
  disabled = false,
  tone = "text-brand",
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className="min-h-12 cursor-pointer justify-center active:opacity-60"
    >
      <AppText
        weight="semibold"
        className={`text-sm ${disabled ? "text-text-secondary" : tone}`}
      >
        {title}
      </AppText>
    </Pressable>
  );
}

/** Collects the emailed code over the form, which stays as the merchant left it. */
export default function BusinessEmailCodeSheet({
  sheetRef,
  email,
  stage,
  emailCode,
  onSend,
  onChangeEmail,
  onLater,
  onDismiss,
}: Props) {
  const insets = useSafeAreaInsets();
  const backHandler = useBottomSheetBackHandler(sheetRef);
  const { code, codeError, secondsLeft, pending } = emailCode;
  const isBusy = pending !== null;
  const address = (
    <AppText weight="bold" className="text-sm text-text-primary">
      {email}
    </AppText>
  );

  return (
    <BottomSheetModal
      ref={sheetRef}
      enableDynamicSizing
      enablePanDownToClose
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustResize"
      onChange={backHandler.onChange}
      onDismiss={() => {
        backHandler.onDismiss();
        onDismiss();
      }}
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
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 24,
          paddingBottom: Math.max(insets.bottom, 24),
        }}
      >
        <AppText weight="bold" className="mb-2 text-xl text-text-primary">
          {stage === "ask" ? "Verify your email first?" : "Check your email"}
        </AppText>

        {stage === "ask" ? (
          <>
            <AppText className="mb-6 text-sm leading-5 text-text-secondary">
              We&apos;ll send a 6-digit code to {address}. You&apos;ll need this
              before you can submit.
            </AppText>
            {emailCode.fieldError && (
              <AppText
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                className="mb-4 text-sm text-text-error"
              >
                {emailCode.fieldError}
              </AppText>
            )}
            <Button
              title="Send Code"
              rounded="full"
              textWeight="bold"
              loading={pending === "send"}
              onPress={onSend}
            />
          </>
        ) : (
          <>
            <AppText className="text-sm leading-5 text-text-secondary">
              Enter the 6-digit code we sent to {address}. It works for 10
              minutes.
            </AppText>

            {/* One real input covers the boxes, so pasting and deleting work as usual */}
            <View className="mb-2 mt-5">
              <View
                importantForAccessibility="no-hide-descendants"
                className="flex-row gap-2"
              >
                {DIGITS.map((index) => (
                  <View
                    key={index}
                    className={`h-14 flex-1 items-center justify-center rounded-input border bg-surface ${
                      codeError
                        ? "border-text-error"
                        : index === code.length && !isBusy
                          ? "border-brand"
                          : "border-border-primary"
                    }`}
                  >
                    <AppText
                      weight="bold"
                      className="text-xl text-text-primary"
                    >
                      {code[index] ?? ""}
                    </AppText>
                  </View>
                ))}
              </View>
              <BottomSheetTextInput
                accessibilityLabel="6-digit code"
                keyboardType="number-pad"
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                autoFocus
                caretHidden
                maxLength={6}
                editable={!isBusy}
                value={code}
                onChangeText={emailCode.changeCode}
                style={{
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  left: 0,
                  right: 0,
                  color: "transparent",
                  backgroundColor: "transparent",
                }}
              />
            </View>

            {/* Result of the last check, or where to look for the email */}
            {pending === "verify" ? (
              <View className="min-h-6 flex-row items-center gap-2">
                <ActivityIndicator
                  size="small"
                  color={theme.extends.colors.brand}
                />
                <AppText
                  accessibilityLiveRegion="polite"
                  className="text-sm text-text-secondary"
                >
                  Checking your code…
                </AppText>
              </View>
            ) : codeError ? (
              <AppText
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                className="min-h-6 text-sm text-text-error"
              >
                {codeError}
              </AppText>
            ) : (
              <AppText className="min-h-6 text-sm text-text-secondary">
                No email? Check your spam folder.
              </AppText>
            )}

            {emailCode.canRetry && (
              <Button
                title="Try Again"
                size="sm"
                variant="soft"
                rounded="full"
                className="mt-3"
                disabled={isBusy}
                onPress={emailCode.retry}
              />
            )}

            <View className="mt-3 flex-row justify-between">
              <TextAction
                title={
                  secondsLeft > 0
                    ? `Resend in ${formatWait(secondsLeft)}`
                    : pending === "send"
                      ? "Sending…"
                      : "Resend code"
                }
                disabled={secondsLeft > 0 || isBusy}
                onPress={() => void emailCode.resend()}
              />
              <TextAction
                title="Change email"
                disabled={isBusy}
                onPress={onChangeEmail}
              />
            </View>
          </>
        )}

        {onLater && (
          <View className="mt-1 items-center">
            <TextAction
              title="Verify later"
              tone="text-text-secondary"
              disabled={isBusy}
              onPress={onLater}
            />
          </View>
        )}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}
