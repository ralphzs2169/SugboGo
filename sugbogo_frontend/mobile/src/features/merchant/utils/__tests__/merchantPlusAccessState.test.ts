import { plusStatus } from "../../__tests__/merchantPlusAnalytics.fixtures";
import {
  allowsMerchantPlus,
  merchantPlusAccessState,
} from "../merchantPlusAccessState";

const paid = {
  ...plusStatus(false),
  has_plus_access: true,
  access_source: "maya_test" as const,
  paid_payment_id: 7,
  entitlement_expires_at: "2026-12-15T04:00:00Z",
};
const resolve = (status: unknown, error: unknown = null, loading = false) =>
  merchantPlusAccessState({
    status: status as Parameters<typeof merchantPlusAccessState>[0]["status"],
    error,
    loading,
  });

describe("merchantPlusAccessState", () => {
  it("confirms preview, paid, and restricted answers", () => {
    expect(resolve(plusStatus())).toBe("preview");
    expect(resolve(paid)).toBe("paid");
    expect(resolve({ ...paid, enforcement_enabled: false })).toBe("paid");
    expect(resolve(plusStatus(false))).toBe("restricted");
  });

  it("keeps loading and errors separate, even with an older granted answer", () => {
    expect(resolve(undefined, null, true)).toBe("loading");
    expect(resolve(undefined, new Error("offline"))).toBe("error");
    expect(resolve(paid, new Error("offline"))).toBe("error");
    expect(resolve(plusStatus(), new Error("offline"))).toBe("error");
  });

  it.each([
    ["no answer", undefined],
    ["a null answer", null],
    ["an empty answer", {}],
    ["only a granted flag", { has_plus_access: true }],
    ["a missing access flag", { ...plusStatus(false), has_plus_access: undefined }],
    ["a non-boolean access flag", { ...plusStatus(), has_plus_access: "true" }],
    ["a missing source", { ...plusStatus(), access_source: undefined }],
    ["an unknown source", { ...plusStatus(), access_source: "trial" }],
    ["a missing enforcement flag", { ...plusStatus(), enforcement_enabled: undefined }],
    ["preview while enforcement is on", { ...plusStatus(), enforcement_enabled: true }],
    ["access without a source", { ...plusStatus(), access_source: "none" }],
    ["paid access without a payment", { ...paid, paid_payment_id: null }],
    ["paid access without an end date", { ...paid, entitlement_expires_at: null }],
    ["paid access with an invalid end date", { ...paid, entitlement_expires_at: "soon" }],
    ["a denial while enforcement is off", { ...plusStatus(false), enforcement_enabled: false }],
    ["a denial with a paid source", { ...paid, has_plus_access: false }],
  ])("does not trust %s", (_label, status) => {
    const state = resolve(status);
    expect(state).toBe("unverified");
    expect(allowsMerchantPlus(state)).toBe(false);
  });

  it("opens reports only for preview and paid access", () => {
    expect(allowsMerchantPlus("preview")).toBe(true);
    expect(allowsMerchantPlus("paid")).toBe(true);
    for (const state of ["loading", "error", "unverified", "restricted"] as const) {
      expect(allowsMerchantPlus(state)).toBe(false);
    }
  });
});
