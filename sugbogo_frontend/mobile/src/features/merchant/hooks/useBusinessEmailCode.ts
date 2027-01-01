import { useEffect, useRef, useState } from "react";
import { z } from "zod";

import { useAuthStore } from "@/features/auth/store/auth.store";
import { getRetryAfterMessage } from "@/shared/utils/retryAfterMessage";

import {
  sendBusinessEmailCode,
  verifyBusinessEmailCode,
  type BusinessEmailTarget,
} from "../api/businessEmail.service";
import {
  readSentCode,
  writeSentCode,
  type SentBusinessEmailCode,
} from "../utils/registrationRecovery.storage";

const CODE_LIFETIME = 10 * 60 * 1000;

type Options = {
  target: BusinessEmailTarget;
  /** The normalized address being verified. */
  email: string;
  onVerified: (email: string) => void;
};

/** Sends and checks the emailed code for one business address at a time. */
export default function useBusinessEmailCode({
  target,
  email,
  onVerified,
}: Options) {
  const ownerId = useAuthStore((state) => state.user?.id);
  const [sent, setSent] = useState<SentBusinessEmailCode | null>(null);
  const [code, setCode] = useState("");
  /** Shown under the email field, before a code box exists. */
  const [fieldError, setFieldError] = useState<string>();
  const [codeError, setCodeError] = useState<string>();
  /** Whether the same digits can be checked again after a failed connection. */
  const [canRetry, setCanRetry] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [pending, setPending] = useState<"send" | "verify" | null>(null);
  const busy = useRef(false);
  const resendAt = sent?.email === email ? sent.resendAt : 0;

  useEffect(() => {
    const update = () =>
      setSecondsLeft(Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)));
    update();
    if (!resendAt) return;
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [resendAt]);

  function remember(value: SentBusinessEmailCode | null) {
    setSent(value);
    void writeSentCode(value);
  }

  function clearMessages() {
    setFieldError(undefined);
    setCodeError(undefined);
    setCanRetry(false);
  }

  /** Forget what was typed for the previous address. */
  function reset() {
    clearMessages();
    setCode("");
  }

  /**
   * Send a code, unless the account already confirmed this address.
   *
   * Returns whether the code box should open. Problems with a resend are shown
   * beside the code, because that box is already open.
   */
  async function send(address = email, isResend = false): Promise<boolean> {
    if (busy.current) return false;
    const showError = isResend ? setCodeError : setFieldError;
    clearMessages();
    if (!z.email().safeParse(address).success) {
      showError(
        address ? "Please enter a valid email." : "Business email is required.",
      );
      return false;
    }

    busy.current = true;
    setPending("send");
    const response = await sendBusinessEmailCode(target, address);
    busy.current = false;
    setPending(null);

    if (response.success) {
      setCode("");
      if (response.data.verified) {
        remember(null);
        onVerified(response.data.email);
        return false;
      }
      const now = Date.now();
      remember({
        ownerId: ownerId ?? 0,
        target,
        email: address,
        resendAt: now + response.data.resend_in * 1000,
        expiresAt: now + CODE_LIFETIME,
      });
      return true;
    }

    if (response.code === "RATE_LIMIT_EXCEEDED") {
      const wait = Number(response.errors?.retry_after ?? response.retry_after);
      showError(`Too many codes were sent. ${getRetryAfterMessage(wait)}`);
      return false;
    }
    showError(response.message || "The email was not sent. Please try again.");
    return false;
  }

  /** Use the code that is already in the inbox, or send the first one. */
  async function open(): Promise<boolean> {
    if (busy.current) return false;
    const known = sent ?? (ownerId ? await readSentCode(ownerId) : null);
    if (
      known?.target === target &&
      known.email === email &&
      known.expiresAt > Date.now()
    ) {
      clearMessages();
      setSent(known);
      return true;
    }
    return send();
  }

  async function verify(digits = code): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setPending("verify");
    clearMessages();
    const response = await verifyBusinessEmailCode(target, email, digits);
    busy.current = false;
    setPending(null);

    if (response.success) {
      setCode("");
      remember(null);
      onVerified(response.data.email);
      return;
    }
    setCodeError(response.message || "Unable to check the code.");
    if (response.code === "VALIDATION_ERROR") setCode("");
    else setCanRetry(true);
  }

  /** Keep only digits and check the code as soon as it is complete. */
  function changeCode(next: string) {
    if (busy.current) return;
    const digits = next.replace(/\D/g, "").slice(0, 6);
    setCodeError(undefined);
    setCanRetry(false);
    setCode(digits);
    if (digits.length === 6 && digits !== code) void verify(digits);
  }

  return {
    code,
    changeCode,
    codeError,
    canRetry,
    fieldError,
    secondsLeft,
    pending,
    open,
    resend: () => send(email, true),
    send,
    retry: () => verify(),
    reset,
  };
}
