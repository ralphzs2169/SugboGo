import apiClient from "@/shared/api/apiClient.service";
import { request } from "@/shared/api/request.service";
import type { ApiResponse } from "@/shared/types/apiResponse.types";
import type { MerchantPlusCheckout } from "../types/merchantPlusCheckout.types";
import type { MerchantPlusStatus } from "../types/merchantPlusAnalytics.types";

// The server makes several Maya requests in turn: check, cancel, check again, create.
const START_OVER_TIMEOUT = 45000;

/** Requests server-priced checkout, optionally retrying a server-identified attempt. */
export function createMerchantPlusCheckout(
  signal?: AbortSignal,
  retryCheckoutReference?: string,
): Promise<ApiResponse<MerchantPlusCheckout>> {
  const body = retryCheckoutReference
    ? { retry_checkout_reference: retryCheckoutReference }
    : {};
  return request(apiClient.post("/merchant/plus/checkout/", body, { signal }));
}

/** Asks the server to close a pending checkout with Maya before replacing it. */
export function startOverMerchantPlusCheckout(
  startOverCheckoutReference: string,
  signal?: AbortSignal,
): Promise<ApiResponse<MerchantPlusCheckout>> {
  return request(
    apiClient.post(
      "/merchant/plus/checkout/",
      { start_over_checkout_reference: startOverCheckoutReference },
      { signal, timeout: START_OVER_TIMEOUT },
    ),
  );
}

/** Requests independent backend verification of the current owned purchase. */
export function reconcileMerchantPlusPayment(
  signal?: AbortSignal,
): Promise<ApiResponse<MerchantPlusStatus>> {
  return request(
    apiClient.post("/merchant/plus/payment/reconcile/", {}, { signal }),
  );
}
