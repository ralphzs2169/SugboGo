import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react-native";
import { router } from "expo-router";
import Toast from "react-native-toast-message";

import MerchantBusinessInformationEditScreen from "../MerchantBusinessInformationEditScreen";

jest.setTimeout(15000);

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

const mockProfile = jest.fn();
const mockUpdateInformation = jest.fn();
const mockApplyVerifiedEmail = jest.fn();
const mockSendCode = jest.fn();
const mockVerifyCode = jest.fn();
const mockSetOptions = jest.fn();
const mockConfirmModal = jest.fn((_props: unknown) => null);

jest.mock("../../../hooks/business-profile/useMerchantBusinessProfile", () => ({
  __esModule: true,
  default: () => mockProfile(),
}));

jest.mock(
  "../../../hooks/business-profile/useUpdateMerchantBusinessInformation",
  () => ({
    __esModule: true,
    default: () => ({
      updateInformation: mockUpdateInformation,
      applyVerifiedEmail: mockApplyVerifiedEmail,
      isSaving: false,
    }),
  }),
);

jest.mock("../../../api/businessEmail.service", () => ({
  sendBusinessEmailCode: (...args: unknown[]) => mockSendCode(...args),
  verifyBusinessEmailCode: (...args: unknown[]) => mockVerifyCode(...args),
}));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock("expo-router", () => ({
  router: { back: jest.fn() },
  useIsFocused: () => true,
  useNavigation: () => ({
    setOptions: mockSetOptions,
    isFocused: () => true,
    dispatch: jest.fn(),
  }),
  useFocusEffect: (callback: () => void) =>
    jest.requireActual("react").useEffect(callback, [callback]),
}));

jest.mock(
  "expo-router/build/react-navigation/elements/Header/HeaderBackButton",
  () => ({
    HeaderBackButton: ({ onPress }: { onPress: () => void }) => {
      const { Pressable, Text } = jest.requireActual("react-native");
      return (
        <Pressable onPress={onPress} accessibilityLabel="Back">
          <Text>Back</Text>
        </Pressable>
      );
    },
  }),
);

jest.mock("@/shared/components/modals/ConfirmModal", () => ({
  __esModule: true,
  default: (props: unknown) => mockConfirmModal(props),
}));

jest.mock("react-native-toast-message", () => ({
  show: jest.fn(),
}));

const business = {
  id: 7,
  status: "active",
  description: "Original business description",
  contact_number: "09171234567",
  business_email: "original@example.com",
  website: "https://example.com",
};

describe("MerchantBusinessInformationEditScreen", () => {
  afterEach(async () => {
    await cleanup();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockProfile.mockReturnValue({
      business,
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    });
    mockUpdateInformation.mockResolvedValue({
      description: business.description,
      contact_number: business.contact_number,
      business_email: business.business_email,
      website: business.website,
    });
  });

  it("keeps fields hidden while the business first loads", async () => {
    mockProfile.mockReturnValue({
      business: null,
      isLoading: true,
      error: null,
      refetch: jest.fn(),
    });
    const screen = await render(<MerchantBusinessInformationEditScreen />);
    expect(
      screen.getByTestId("merchant-business-information-skeleton"),
    ).toBeTruthy();
    expect(
      screen.queryByPlaceholderText("Tell explorers about your business..."),
    ).toBeNull();
  });

  it("renders cached field values without a skeleton during refetch", async () => {
    mockProfile.mockReturnValue({
      business,
      isLoading: true,
      error: null,
      refetch: jest.fn(),
    });
    const screen = await render(<MerchantBusinessInformationEditScreen />);
    expect(
      screen.queryByTestId("merchant-business-information-skeleton"),
    ).toBeNull();
    expect(screen.getByDisplayValue(business.description)).toBeTruthy();
  });

  it("initializes the fetched fields before revealing the editor", async () => {
    mockProfile.mockReturnValue({
      business: null,
      isLoading: true,
      error: null,
      refetch: jest.fn(),
    });
    const screen = await render(<MerchantBusinessInformationEditScreen />);
    expect(
      screen.getByTestId("merchant-business-information-skeleton"),
    ).toBeTruthy();

    mockProfile.mockReturnValue({
      business,
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    });
    await act(async () => {
      screen.rerender(<MerchantBusinessInformationEditScreen />);
    });
    expect(
      screen.queryByTestId("merchant-business-information-skeleton"),
    ).toBeNull();
    expect(screen.getByDisplayValue(business.description)).toBeTruthy();
    expect(screen.getByDisplayValue(business.business_email)).toBeTruthy();
  });

  it("preserves unsaved fields when the same business refetches", async () => {
    const screen = await render(<MerchantBusinessInformationEditScreen />);
    await fireEvent.changeText(
      screen.getByDisplayValue(business.description),
      "My unsaved description",
    );
    mockProfile.mockReturnValue({
      business: { ...business, description: "Updated on server" },
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    });
    await act(async () => {
      screen.rerender(<MerchantBusinessInformationEditScreen />);
    });
    expect(screen.getByDisplayValue("My unsaved description")).toBeTruthy();
  });

  it("does not render the form for a suspended business", async () => {
    mockProfile.mockReturnValue({
      business: { ...business, status: "suspended" },
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    });

    const screen = await render(<MerchantBusinessInformationEditScreen />);

    expect(screen.getByText("Editing unavailable")).toBeTruthy();
    expect(screen.queryByText("Save Changes")).toBeNull();
  });

  it("synchronizes newer same-business data while pristine without resubmitting untouched directions", async () => {
    mockProfile.mockReturnValue({
      business: { ...business, access_directions: "Old entrance" },
    });
    const screen = await render(<MerchantBusinessInformationEditScreen />);
    mockProfile.mockReturnValue({
      business: { ...business, access_directions: "New entrance" },
    });
    await screen.rerender(<MerchantBusinessInformationEditScreen />);
    expect(screen.getByDisplayValue("New entrance")).toBeTruthy();
    expect(screen.queryByDisplayValue("Old entrance")).toBeNull();
    await fireEvent.changeText(
      screen.getByDisplayValue(business.description),
      "Updated description",
    );
    await fireEvent.press(screen.getByText("Save Changes"));
    await waitFor(() =>
      expect(mockUpdateInformation).toHaveBeenCalledWith({
        description: "Updated description",
      }),
    );
  });

  it("preserves dirty directions when newer same-business data arrives", async () => {
    const screen = await render(<MerchantBusinessInformationEditScreen />);
    await fireEvent.changeText(
      screen.getByLabelText("Access notes"),
      "My entrance draft",
    );
    mockProfile.mockReturnValue({
      business: { ...business, access_directions: "New server directions" },
    });
    await screen.rerender(<MerchantBusinessInformationEditScreen />);
    expect(screen.getByDisplayValue("My entrance draft")).toBeTruthy();
    await fireEvent.press(screen.getByText("Save Changes"));
    await waitFor(() =>
      expect(mockUpdateInformation).toHaveBeenCalledWith({
        access_directions: "My entrance draft",
      }),
    );
  });

  it("does not write stale untouched directions when a dirty form refetches", async () => {
    mockProfile.mockReturnValue({
      business: { ...business, access_directions: "Old entrance" },
    });
    const screen = await render(<MerchantBusinessInformationEditScreen />);
    await fireEvent.changeText(
      screen.getByDisplayValue(business.description),
      "My description draft",
    );
    mockProfile.mockReturnValue({
      business: { ...business, access_directions: "New entrance" },
    });
    await screen.rerender(<MerchantBusinessInformationEditScreen />);
    expect(screen.getByDisplayValue("My description draft")).toBeTruthy();
    await fireEvent.press(screen.getByText("Save Changes"));
    await waitFor(() =>
      expect(mockUpdateInformation).toHaveBeenCalledWith({
        description: "My description draft",
      }),
    );
  });

  it("prefills current information and submits only edited fields", async () => {
    const screen = await render(<MerchantBusinessInformationEditScreen />);

    expect(screen.getByDisplayValue(business.description)).toBeTruthy();
    expect(screen.getByDisplayValue(business.contact_number)).toBeTruthy();
    expect(screen.getByDisplayValue(business.business_email)).toBeTruthy();
    expect(screen.getByDisplayValue(business.website)).toBeTruthy();

    expect(
      screen.getByRole("button", { name: "Save Changes" }).props
        .accessibilityState.disabled,
    ).toBe(true);

    await fireEvent.changeText(
      screen.getByDisplayValue(business.description),
      "Updated business description",
    );

    expect(
      screen.getByRole("button", { name: "Save Changes" }).props
        .accessibilityState.disabled,
    ).toBe(false);

    await fireEvent.press(screen.getByText("Save Changes"));

    await waitFor(() => {
      expect(mockUpdateInformation).toHaveBeenCalledWith({
        description: "Updated business description",
      });
      expect(router.back).toHaveBeenCalledTimes(1);
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: "success" }),
      );
    });
  });

  it("loads, edits and clears merchant access directions", async () => {
    mockProfile.mockReturnValue({
      business: { ...business, access_directions: "Use the market entrance." },
      isLoading: false,
      error: null,
      refetch: jest.fn(),
    });
    const screen = await render(<MerchantBusinessInformationEditScreen />);
    await fireEvent.changeText(
      screen.getByDisplayValue("Use the market entrance."),
      "",
    );
    await fireEvent.press(screen.getByText("Save Changes"));
    await waitFor(() =>
      expect(mockUpdateInformation).toHaveBeenCalledWith(
        expect.objectContaining({ access_directions: "" }),
      ),
    );
  });

  it("shows server validation against the directions field", async () => {
    mockUpdateInformation.mockRejectedValue({
      code: "VALIDATION_ERROR",
      errors: { access_directions: ["Directions are too long."] },
    });
    const screen = await render(<MerchantBusinessInformationEditScreen />);
    await fireEvent.changeText(
      screen.getByLabelText("Access notes"),
      "Walk from the chapel.",
    );
    await fireEvent.press(screen.getByText("Save Changes"));
    await waitFor(() =>
      expect(screen.getByText("Directions are too long.")).toBeTruthy(),
    );
    expect(router.back).not.toHaveBeenCalled();
  });

  it("switches the business email with a code and never through Save Changes", async () => {
    const email = "new@example.com";
    mockSendCode.mockResolvedValue({
      success: true,
      data: { email, verified: false, resend_in: 60 },
    });
    mockVerifyCode.mockResolvedValue({
      success: true,
      data: { email, verified: true },
    });
    const screen = await render(<MerchantBusinessInformationEditScreen />);
    await fireEvent.changeText(
      screen.getByDisplayValue(business.business_email),
      email,
    );
    await fireEvent.changeText(
      screen.getByDisplayValue(business.website),
      "https://updated.example.com",
    );
    await fireEvent.press(screen.getByText("Save Changes"));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          text1: "Verify the new business email first",
        }),
      ),
    );
    expect(mockUpdateInformation).not.toHaveBeenCalled();

    await fireEvent.press(
      screen.getByRole("button", { name: "Verify business email" }),
    );
    await fireEvent.changeText(
      await screen.findByLabelText("6-digit code"),
      "123456",
    );
    await waitFor(() =>
      expect(mockApplyVerifiedEmail).toHaveBeenCalledWith(email),
    );
    expect(mockVerifyCode).toHaveBeenCalledWith("business", email, "123456");
  });

  it("disables Save again when an edit is reverted", async () => {
    const screen = await render(<MerchantBusinessInformationEditScreen />);
    const saveButton = screen.getByRole("button", { name: "Save Changes" });

    await fireEvent.changeText(
      screen.getByDisplayValue(business.website),
      "https://updated.example.com",
    );
    expect(saveButton.props.accessibilityState.disabled).toBe(false);

    await fireEvent.changeText(
      screen.getByDisplayValue("https://updated.example.com"),
      business.website,
    );
    expect(saveButton.props.accessibilityState.disabled).toBe(true);
    expect(mockUpdateInformation).not.toHaveBeenCalled();
  });

  it("leaves without confirmation when no information has changed", async () => {
    const screen = await render(<MerchantBusinessInformationEditScreen />);

    fireEvent.press(screen.getByText("Cancel"));

    expect(router.back).toHaveBeenCalledTimes(1);
    expect((mockConfirmModal as jest.Mock).mock.lastCall[0].visible).toBe(
      false,
    );
  });

  it("confirms discarding edits from Cancel and header Back", async () => {
    const screen = await render(<MerchantBusinessInformationEditScreen />);
    await fireEvent.changeText(
      screen.getByDisplayValue(business.description),
      "Updated business description",
    );

    await fireEvent.press(screen.getByText("Cancel"));
    await waitFor(() =>
      expect((mockConfirmModal as jest.Mock).mock.lastCall[0].visible).toBe(
        true,
      ),
    );
    expect(router.back).not.toHaveBeenCalled();

    await act(async () => {
      (mockConfirmModal as jest.Mock).mock.lastCall[0].onCancel();
    });

    const headerLeft = mockSetOptions.mock.lastCall?.[0].headerLeft;
    const header = await render(headerLeft());
    await fireEvent.press(header.getByLabelText("Back"));
    await waitFor(() =>
      expect((mockConfirmModal as jest.Mock).mock.lastCall[0].visible).toBe(
        true,
      ),
    );
    expect(router.back).not.toHaveBeenCalled();

    await act(async () => {
      (mockConfirmModal as jest.Mock).mock.lastCall[0].onConfirm();
    });
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(mockUpdateInformation).not.toHaveBeenCalled();
  });

  it("renders backend field errors on the corresponding input", async () => {
    mockUpdateInformation.mockRejectedValue({
      success: false,
      code: "VALIDATION_ERROR",
      message: "Enter a valid Philippine mobile number.",
      errors: {
        contact_number: ["Enter a valid Philippine mobile number."],
      },
    });
    const screen = await render(<MerchantBusinessInformationEditScreen />);

    await fireEvent.changeText(
      screen.getByDisplayValue(business.contact_number),
      "09170000000",
    );
    await fireEvent.press(screen.getByText("Save Changes"));

    await waitFor(() => {
      expect(
        screen.getByText("Enter a valid Philippine mobile number."),
      ).toBeTruthy();
    });
    expect(router.back).not.toHaveBeenCalled();
  });

  it("prevents a duplicate save while the first request is pending", async () => {
    let resolveSave: (value: unknown) => void = () => {};
    mockUpdateInformation.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    const screen = await render(<MerchantBusinessInformationEditScreen />);

    await fireEvent.changeText(
      screen.getByDisplayValue(business.description),
      "Updated business description",
    );
    await fireEvent.press(screen.getByText("Save Changes"));
    await fireEvent.press(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(mockUpdateInformation).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.getByDisplayValue("Updated business description").props.editable,
    ).toBe(false);
    await fireEvent.press(screen.getByText("Cancel"));
    expect(router.back).not.toHaveBeenCalled();

    await act(async () => {
      resolveSave({});
    });
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
  });
  it("keeps cached content with targeted refresh recovery and clears it after retry", async () => {
    const refetch = jest.fn();
    mockProfile.mockReturnValue({
      business,
      isLoading: false,
      error: { code: "NETWORK_ERROR", message: "Offline" },
      refetch,
    });
    const screen = await render(<MerchantBusinessInformationEditScreen />);
    expect(screen.getByDisplayValue(business.description)).toBeTruthy();
    expect(screen.getByText("Unable to refresh business")).toBeTruthy();
    await fireEvent.press(
      screen.getByRole("button", { name: /Tap to retry/i }),
    );
    expect(refetch).toHaveBeenCalledTimes(1);
    mockProfile.mockReturnValue({
      business,
      isLoading: false,
      error: null,
      refetch,
    });
    await screen.rerender(<MerchantBusinessInformationEditScreen />);
    expect(screen.queryByText("Unable to refresh business")).toBeNull();
  });
});

jest.mock("expo-router/react-navigation", () => ({
  usePreventRemove: jest.fn(),
}));
