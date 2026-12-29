import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { z } from "zod";

import { theme } from "@/constants/theme";
import { useAuthStore } from "@/features/auth/store/auth.store";
import AppText from "@/shared/components/AppText";
import Button from "@/shared/components/Button";
import FormInput from "@/shared/components/form/FormInput";

import {
  sendBusinessEmailCode,
  verifyBusinessEmailCode,
  type BusinessEmailTarget,
} from "../api/businessEmail.service";
import {
  isBusinessEmailVerified,
  normalizeBusinessEmail,
} from "../utils/businessEmail.utils";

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
};

function formatWait(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Collects the public business email and proves it with an emailed code.
 *
 * The code box belongs to one address: typing another address hides it, so
 * the merchant always verifies exactly what explorers will see.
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
}: Props) {
  const accountEmail = useAuthStore((state) => state.user?.email);
  const [codeEmail, setCodeEmail] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<string>();
  const [codeError, setCodeError] = useState<string>();
  const [resendAt, setResendAt] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [pending, setPending] = useState<"send" | "verify" | null>(null);
  const busy = useRef(false);

  const email = normalizeBusinessEmail(value);
  const isVerified = isBusinessEmailVerified(value, verifiedEmail);
  const showCodeBox = !isVerified && codeEmail === email;

  useEffect(() => {
    if (!resendAt) return;
    const update = () => {
      const left = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left === 0) setResendAt(0);
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [resendAt]);

  function handleChange(next: string) {
    setMessage(undefined);
    setCodeError(undefined);
    setCode("");
    onChangeText(next);
  }

  async function handleSend() {
    if (busy.current) return;
    if (!z.email().safeParse(email).success) {
      setMessage(
        email ? "Please enter a valid email." : "Business email is required.",
      );
      return;
    }
    busy.current = true;
    setPending("send");
    setMessage(undefined);
    setCodeError(undefined);
    const response = await sendBusinessEmailCode(target, email);
    busy.current = false;
    setPending(null);

    if (response.success) {
      setCode("");
      setCodeEmail(email);
      setResendAt(Date.now() + response.data.resend_in * 1000);
      return;
    }

    const wait = Number(response.errors?.retry_after ?? response.retry_after);
    if (response.code === "RATE_LIMIT_EXCEEDED" && wait > 0) {
      // A code may already be in the inbox, for example after reopening this step.
      setCodeEmail(email);
      setResendAt(Date.now() + wait * 1000);
      setMessage(
        "Please wait before asking for another code. If you already have one, enter it below.",
      );
      return;
    }
    setMessage(response.message || "The email was not sent. Please try again.");
  }

  async function handleVerify() {
    if (busy.current) return;
    if (!/^\d{6}$/.test(code)) {
      setCodeError("Enter the 6-digit code.");
      return;
    }
    busy.current = true;
    setPending("verify");
    setCodeError(undefined);
    const response = await verifyBusinessEmailCode(target, email, code);
    busy.current = false;
    setPending(null);

    if (!response.success) {
      setCodeError(response.message || "Unable to check the code. Try again.");
      return;
    }
    setCode("");
    setCodeEmail(null);
    setMessage(undefined);
    onVerified(response.data.email);
  }

  const canEdit = editable && pending === null;
  const canUseAccountEmail =
    canEdit && accountEmail && normalizeBusinessEmail(accountEmail) !== email;

  return (
    <View>
      <FormInput
        label="Business Email"
        required
        placeholder="business@example.com"
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        helperText="Explorers will see this email on your business profile."
        value={value}
        editable={canEdit}
        onChangeText={handleChange}
        onBlur={onBlur}
        error={message ?? error}
        rightElement={
          canUseAccountEmail ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => handleChange(accountEmail)}
              hitSlop={12}
              className="cursor-pointer active:opacity-70"
            >
              <AppText weight="semibold" className="text-xs text-brand">
                Use my account email
              </AppText>
            </Pressable>
          ) : undefined
        }
      />

      {isVerified ? (
        <View
          accessibilityLiveRegion="polite"
          className="-mt-3 mb-5 flex-row items-center gap-1"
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
      ) : (
        <View className="-mt-2 mb-5">
          {showCodeBox && (
            <>
              <FormInput
                label="6-digit code"
                placeholder="000000"
                keyboardType="number-pad"
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                maxLength={6}
                helperText={`Check the inbox of ${email}. The code works for 10 minutes.`}
                value={code}
                editable={canEdit}
                onChangeText={(next) => {
                  setCodeError(undefined);
                  setCode(next.replace(/\D/g, ""));
                }}
                error={codeError}
              />
              <Button
                title="Verify Email"
                size="sm"
                rounded="full"
                className="mb-3"
                loading={pending === "verify"}
                disabled={!canEdit}
                onPress={handleVerify}
              />
            </>
          )}
          <Button
            title={
              secondsLeft > 0
                ? `Send again in ${formatWait(secondsLeft)}`
                : showCodeBox
                  ? "Send a New Code"
                  : "Send Code"
            }
            variant="soft"
            size="sm"
            rounded="full"
            loading={pending === "send"}
            disabled={!canEdit || secondsLeft > 0}
            onPress={handleSend}
          />
        </View>
      )}
    </View>
  );
}
