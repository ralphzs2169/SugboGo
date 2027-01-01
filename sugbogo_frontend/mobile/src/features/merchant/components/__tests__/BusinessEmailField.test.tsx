import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { createRef, useState } from "react";

import BusinessEmailField, {
  type BusinessEmailFieldHandle,
} from "../BusinessEmailField";
import {
  sendBusinessEmailCode,
  verifyBusinessEmailCode,
} from "../../api/businessEmail.service";

jest.mock("@react-native-async-storage/async-storage", () =>
  jest.requireActual(
    "@react-native-async-storage/async-storage/jest/async-storage-mock",
  ),
);
jest.mock("@gorhom/bottom-sheet", () => {
  const React = jest.requireActual("react");
  const { TextInput, View } = jest.requireActual("react-native");
  const BottomSheetModal = ({ ref, children, onDismiss }: any) => {
    const [open, setOpen] = React.useState(false);
    React.useImperativeHandle(ref, () => ({
      present: () => setOpen(true),
      dismiss: () => {
        setOpen(false);
        onDismiss();
      },
    }));
    return open ? <View>{children}</View> : null;
  };
  return {
    BottomSheetModal,
    BottomSheetScrollView: View,
    BottomSheetTextInput: TextInput,
    BottomSheetBackdrop: () => null,
  };
});
jest.mock("@/shared/utils/presentBottomSheet.utils", () => ({
  presentBottomSheet: (sheet: any) => sheet.current.present(),
}));
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("expo-router", () => ({ useIsFocused: () => true }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock("../../api/businessEmail.service", () => ({
  sendBusinessEmailCode: jest.fn(),
  verifyBusinessEmailCode: jest.fn(),
}));
jest.mock("@/features/auth/store/auth.store", () => ({
  useAuthStore: (select: (state: unknown) => unknown) =>
    select({ user: { id: 1, email: "account@example.com" } }),
}));

const send = jest.mocked(sendBusinessEmailCode);
const verify = jest.mocked(verifyBusinessEmailCode);
const fieldRef = createRef<BusinessEmailFieldHandle>();

function Field({
  initial = "shop@example.com",
  target = "application" as const,
}: {
  initial?: string;
  target?: "application" | "business";
}) {
  const [value, setValue] = useState(initial);
  const [verified, setVerified] = useState<string | null>(null);
  return (
    <BusinessEmailField
      target={target}
      value={value}
      onChangeText={setValue}
      verifiedEmail={verified}
      onVerified={setVerified}
      handleRef={fieldRef}
    />
  );
}

type Screen = Awaited<ReturnType<typeof render>>;

async function openSheet(screen: Screen) {
  await fireEvent.press(
    screen.getByRole("button", { name: "Verify business email" }),
  );
  return screen.findByLabelText("6-digit code");
}

describe("BusinessEmailField", () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    send.mockImplementation(async (_target, email) => ({
      success: true,
      message: "",
      data: { email, verified: false, resend_in: 60 },
    }));
    verify.mockImplementation(async (_target, email) => ({
      success: true,
      message: "",
      data: { email, verified: true },
    }));
  });

  it("checks the code by itself after the last digit, then closes as Verified", async () => {
    const screen = await render(<Field />);
    const code = await openSheet(screen);
    expect(screen.getByText(/^Resend in /)).toBeTruthy();
    await fireEvent.changeText(code, "12345");
    expect(verify).not.toHaveBeenCalled();
    await fireEvent.changeText(code, "123456");
    await waitFor(() => expect(screen.getByText("Verified")).toBeTruthy());
    expect(verify).toHaveBeenCalledWith(
      "application",
      "shop@example.com",
      "123456",
    );
    expect(screen.queryByLabelText("6-digit code")).toBeNull();
    await fireEvent.changeText(
      screen.getByDisplayValue("shop@example.com"),
      "new@example.com",
    );
    expect(screen.queryByText("Verified")).toBeNull();
  });

  it("clears a wrong code so the next one can be typed at once", async () => {
    verify.mockResolvedValueOnce({
      success: false,
      message: "That code is incorrect. Check the email and try again.",
      code: "VALIDATION_ERROR",
    });
    const screen = await render(<Field />);
    await fireEvent.changeText(await openSheet(screen), "000000");
    expect(await screen.findByText(/That code is incorrect/)).toBeTruthy();
    expect(screen.getByLabelText("6-digit code").props.value).toBe("");
    expect(screen.queryByText("Try Again")).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("6-digit code"), "123456");
    await waitFor(() => expect(screen.getByText("Verified")).toBeTruthy());
  });

  it("keeps the digits and offers another try when the connection fails", async () => {
    verify.mockResolvedValueOnce({
      success: false,
      message: "Check your connection.",
      code: "NETWORK_ERROR",
    });
    const screen = await render(<Field />);
    await fireEvent.changeText(await openSheet(screen), "123456");
    await fireEvent.press(await screen.findByText("Try Again"));
    await waitFor(() => expect(screen.getByText("Verified")).toBeTruthy());
    expect(verify).toHaveBeenCalledTimes(2);
    expect(verify).toHaveBeenLastCalledWith(
      "application",
      "shop@example.com",
      "123456",
    );
  });

  it("opens the same code again after the app was closed, without another email", async () => {
    const first = await render(<Field />);
    await openSheet(first);
    await first.unmount();
    const screen = await render(<Field />);
    await openSheet(screen);
    expect(send).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("Change email"));
    expect(screen.queryByLabelText("6-digit code")).toBeNull();
    await fireEvent.changeText(
      screen.getByDisplayValue("shop@example.com"),
      "fixed@example.com",
    );
    await openSheet(screen);
    expect(send).toHaveBeenLastCalledWith("application", "fixed@example.com");
  });

  it("explains a failed or limited send under the field and stays closed", async () => {
    send
      .mockResolvedValueOnce({
        success: false,
        message: "The email was not sent. Please try again.",
        code: "BUSINESS_EMAIL_NOT_SENT",
      })
      .mockResolvedValueOnce({
        success: false,
        message: "Too many requests.",
        code: "RATE_LIMIT_EXCEEDED",
        retry_after: 600,
      });
    const screen = await render(<Field />);
    const button = screen.getByRole("button", {
      name: "Verify business email",
    });
    await fireEvent.press(button);
    expect(
      await screen.findByText("The email was not sent. Please try again."),
    ).toBeTruthy();
    await fireEvent.press(button);
    expect(await screen.findByText(/try again in 10 minutes/)).toBeTruthy();
    expect(screen.queryByLabelText("6-digit code")).toBeNull();
  });

  it("verifies a confirmed account email in one tap", async () => {
    send.mockResolvedValueOnce({
      success: true,
      message: "",
      data: { email: "account@example.com", verified: true, resend_in: 0 },
    });
    const screen = await render(<Field initial="" />);
    await fireEvent.press(screen.getByText("Use my account email"));
    await waitFor(() => expect(screen.getByText("Verified")).toBeTruthy());
    expect(screen.queryByLabelText("6-digit code")).toBeNull();
    expect(screen.queryByText("Use my account email")).toBeNull();
  });

  it("only fills in the account email on a live listing", async () => {
    const screen = await render(<Field initial="" target="business" />);
    await fireEvent.press(screen.getByText("Use my account email"));
    expect(screen.getByDisplayValue("account@example.com")).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["the code is accepted", "the merchant chooses to wait"])(
    "continues once %s, and not when the sheet is closed",
    async (path) => {
      const onContinue = jest.fn();
      const screen = await render(<Field />);
      const ask = () =>
        act(async () => fieldRef.current!.askBeforeContinuing(onContinue));
      await ask();
      expect(screen.getByText("Verify your email first?")).toBeTruthy();
      expect(send).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByText("Send Code"));
      await screen.findByLabelText("6-digit code");
      await fireEvent.press(screen.getByText("Change email"));
      expect(onContinue).not.toHaveBeenCalled();

      await ask();
      if (path === "the code is accepted") {
        await fireEvent.press(screen.getByText("Send Code"));
        await fireEvent.changeText(
          await screen.findByLabelText("6-digit code"),
          "123456",
        );
      } else {
        await fireEvent.press(screen.getByText("Verify later"));
      }
      await waitFor(() => expect(onContinue).toHaveBeenCalledTimes(1));
    },
  );
});
