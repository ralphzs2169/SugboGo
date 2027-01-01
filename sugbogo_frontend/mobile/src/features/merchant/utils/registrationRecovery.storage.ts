import AsyncStorage from "@react-native-async-storage/async-storage";

import type { BusinessEmailTarget } from "../api/businessEmail.service";

const IDENTITY_KEY = "sugbogo_registration_identity";
const CODE_KEY = "sugbogo_business_email_code";

/** Unsaved Business Identity answers, with the saved version they started from. */
export type IdentityRecovery = {
  ownerId: number;
  savedVersion: string;
  values: Record<string, unknown>;
  /** An address the server accepted a code for, which the next save will use. */
  verifiedEmail: string | null;
};

/** Which address received a code, so its code box can be opened again. */
export type SentBusinessEmailCode = {
  ownerId: number;
  target: BusinessEmailTarget;
  email: string;
  resendAt: number;
  expiresAt: number;
};

// Recovery is a convenience: a storage failure must never block registration.
async function read<Value extends { ownerId: number }>(
  key: string,
  ownerId: number,
): Promise<Value | null> {
  try {
    const stored = await AsyncStorage.getItem(key);
    const value = stored ? (JSON.parse(stored) as Value) : null;
    if (value?.ownerId === ownerId) return value;
    if (stored) await AsyncStorage.removeItem(key);
  } catch {
    /* Continue without the recovered value. */
  }
  return null;
}

async function write(key: string, value: object | null) {
  try {
    if (value) await AsyncStorage.setItem(key, JSON.stringify(value));
    else await AsyncStorage.removeItem(key);
  } catch {
    /* The merchant can still continue while the app stays open. */
  }
}

export const readIdentityRecovery = (ownerId: number) =>
  read<IdentityRecovery>(IDENTITY_KEY, ownerId);
export const writeIdentityRecovery = (value: IdentityRecovery | null) =>
  write(IDENTITY_KEY, value);

export const readSentCode = (ownerId: number) =>
  read<SentBusinessEmailCode>(CODE_KEY, ownerId);
export const writeSentCode = (value: SentBusinessEmailCode | null) =>
  write(CODE_KEY, value);
