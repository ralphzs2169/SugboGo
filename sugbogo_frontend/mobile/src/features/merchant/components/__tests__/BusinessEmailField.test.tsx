import React, { useState } from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";

import BusinessEmailField from "../BusinessEmailField";
import {
  sendBusinessEmailCode,
  verifyBusinessEmailCode,
} from "../../api/businessEmail.service";

jest.mock("../../api/businessEmail.service", () => ({
  sendBusinessEmailCode: jest.fn(),
  verifyBusinessEmailCode: jest.fn(),
}));
jest.mock("@/features/auth/store/auth.store", () => ({
  useAuthStore: (select: (state: unknown) => unknown) =>
    select({ user: { email: "account@example.com" } }),
}));

const send = jest.mocked(sendBusinessEmailCode);
const verify = jest.mocked(verifyBusinessEmailCode);

function Field({ initial = "shop@example.com" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  const [verified, setVerified] = useState<string | null>(null);
  return (
    <BusinessEmailField
      target="application"
      value={value}
      onChangeText={setValue}
      verifiedEmail={verified}
      onVerified={setVerified}
    />
  );
}

describe("BusinessEmailField", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    send.mockResolvedValue({
      success: true,
      message: "",
      data: { email: "shop@example.com", resend_in: 60 },
    });
    verify.mockResolvedValue({
      success: true,
      message: "",
      data: { email: "shop@example.com", verified: true },
    });
  });

  it("sends a code, waits before another, and shows Verified after the right code", async () => {
    const screen = await render(<Field />);
    expect(screen.queryByLabelText("6-digit code")).toBeNull();
    await fireEvent.press(screen.getByText("Send Code"));
    const code = await screen.findByLabelText("6-digit code");
    expect(screen.getByText(/^Send again in /)).toBeTruthy();
    await fireEvent.changeText(code, "123456");
    await fireEvent.press(screen.getByText("Verify Email"));
    await waitFor(() => expect(screen.getByText("Verified")).toBeTruthy());
    expect(verify).toHaveBeenCalledWith(
      "application",
      "shop@example.com",
      "123456",
    );
  });

  it("clears Verified when the address changes", async () => {
    const screen = await render(<Field />);
    await fireEvent.press(screen.getByText("Send Code"));
    await fireEvent.changeText(
      await screen.findByLabelText("6-digit code"),
      "123456",
    );
    await fireEvent.press(screen.getByText("Verify Email"));
    await waitFor(() => expect(screen.getByText("Verified")).toBeTruthy());
    await fireEvent.changeText(
      screen.getByDisplayValue("shop@example.com"),
      "new@example.com",
    );
    expect(screen.queryByText("Verified")).toBeNull();
  });

  it("says the email was not sent and lets the merchant retry", async () => {
    send.mockResolvedValueOnce({
      success: false,
      message: "The email was not sent. Please try again.",
      code: "BUSINESS_EMAIL_NOT_SENT",
    });
    const screen = await render(<Field />);
    await fireEvent.press(screen.getByText("Send Code"));
    expect(
      await screen.findByText("The email was not sent. Please try again."),
    ).toBeTruthy();
    expect(screen.queryByLabelText("6-digit code")).toBeNull();
    await fireEvent.press(screen.getByText("Send Code"));
    expect(await screen.findByLabelText("6-digit code")).toBeTruthy();
  });

  it("keeps the code box when the code is wrong", async () => {
    verify.mockResolvedValueOnce({
      success: false,
      message: "That code is incorrect. Check the email and try again.",
      code: "VALIDATION_ERROR",
    });
    const screen = await render(<Field />);
    await fireEvent.press(screen.getByText("Send Code"));
    await fireEvent.changeText(
      await screen.findByLabelText("6-digit code"),
      "000000",
    );
    await fireEvent.press(screen.getByText("Verify Email"));
    expect(await screen.findByText(/That code is incorrect/)).toBeTruthy();
    expect(screen.queryByText("Verified")).toBeNull();
  });

  it("fills in the account email but still asks for a code", async () => {
    const screen = await render(<Field initial="" />);
    await act(async () => {
      fireEvent.press(screen.getByText("Use my account email"));
    });
    expect(screen.getByDisplayValue("account@example.com")).toBeTruthy();
    expect(screen.queryByText("Verified")).toBeNull();
    expect(screen.getByText("Send Code")).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
  });
});
