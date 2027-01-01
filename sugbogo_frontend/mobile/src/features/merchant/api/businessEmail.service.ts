import apiClient from "@/shared/api/apiClient.service";
import { request } from "@/shared/api/request.service";
import type { ApiResponse } from "@/shared/types/apiResponse.types";

/** Whether the code is for a draft application or an approved business. */
export type BusinessEmailTarget = "application" | "business";

const BASE_PATHS: Record<BusinessEmailTarget, string> = {
  application: "/merchant/application/business-email",
  business: "/merchant/business-profile/business-email",
};

/** Emails a 6-digit code, unless the account already confirmed this address. */
export function sendBusinessEmailCode(
  target: BusinessEmailTarget,
  email: string,
): Promise<
  ApiResponse<{ email: string; verified: boolean; resend_in: number }>
> {
  return request(apiClient.post(`${BASE_PATHS[target]}/send-code/`, { email }));
}

/** Checks the code and marks the address verified. */
export function verifyBusinessEmailCode(
  target: BusinessEmailTarget,
  email: string,
  code: string,
): Promise<ApiResponse<{ email: string; verified: boolean }>> {
  return request(
    apiClient.post(`${BASE_PATHS[target]}/verify/`, { email, code }),
  );
}
