import { zodResolver } from "@hookform/resolvers/zod";
import {
  act,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react-native";
import { router } from "expo-router";
import { FormProvider, useForm } from "react-hook-form";

import Button from "@/shared/components/Button";
import type { BusinessLocation } from "@/shared/types/BusinessLocation.types";
import { MERCHANT_REGISTRATION_DEFAULT_VALUES } from "../../../constants/registration/defaultValues.constants";
import { useMerchantRegistrationStore } from "../../../stores/merchantRegistrationStore";
import { merchantRegistrationSchema } from "../../../validation/merchantRegistration.schema";
import BusinessLocationStep from "../steps/BusinessLocationStep";

jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));
jest.mock("../landmark/LandmarksSection", () => {
  const { Text } = jest.requireActual("react-native");
  return function MockLandmarks() {
    return <Text>Landmarks</Text>;
  };
});
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock("../location/LocationPickerMap", () => {
  const { Text } = jest.requireActual("react-native");
  return function MockMap({ onOpenPicker }: { onOpenPicker: () => void }) {
    return <Text onPress={onOpenPicker}>Map</Text>;
  };
});
jest.mock("@gorhom/bottom-sheet", () => {
  const { useImperativeHandle, useState } =
    jest.requireActual<typeof import("react")>("react");
  const { ScrollView, TextInput, View } = jest.requireActual("react-native");
  return {
    BottomSheetBackdrop: () => null,
    BottomSheetScrollView: ScrollView,
    BottomSheetTextInput: TextInput,
    BottomSheetModal: function MockSheet({
      ref,
      onDismiss,
      children,
    }: {
      ref: React.Ref<{ present: () => void; dismiss: () => void }>;
      onDismiss: () => void;
      children: React.ReactNode;
    }) {
      const [open, setOpen] = useState(false);
      useImperativeHandle(ref, () => ({
        present: () => setOpen(true),
        dismiss: () => {
          setOpen(false);
          onDismiss();
        },
      }));
      return open ? <View testID="address-sheet">{children}</View> : null;
    },
  };
});
jest.mock("@/shared/hooks/useBottomSheetBackHandler", () => () => ({
  onChange: jest.fn(),
  onDismiss: jest.fn(),
}));
jest.mock("@/shared/utils/presentBottomSheet.utils", () => ({
  presentBottomSheet: (sheetRef: { current: { present: () => void } | null }) =>
    sheetRef.current?.present(),
}));
jest.mock("../location/BarangaySelect", () => {
  const { TextInput } = jest.requireActual("react-native");
  return function MockBarangaySelect(props: {
    value: string;
    onChange: (value: string) => void;
  }) {
    return (
      <TextInput
        accessibilityLabel="Barangay"
        value={props.value}
        onChangeText={props.onChange}
      />
    );
  };
});
jest.mock("../DuplicateBusinessWarning", () => () => null);

const address = {
  province: "Cebu",
  city: "Cebu City",
  barangay: "Lahug",
  streetAddress: "Gorordo Avenue",
  unit: "",
};

function LocationStep({ disabled = false }: { disabled?: boolean }) {
  const form = useForm({
    resolver: zodResolver(merchantRegistrationSchema),
    defaultValues: MERCHANT_REGISTRATION_DEFAULT_VALUES,
    disabled,
  });
  return (
    <FormProvider {...form}>
      <BusinessLocationStep
        registerErrorScrollTarget={() => ({
          ref: () => {},
          onLayout: () => {},
        })}
      />
      <Button
        title="Continue"
        onPress={() =>
          void form.trigger(["latitude", "streetAddress", "barangay", "city"])
        }
      />
    </FormProvider>
  );
}

function pinLocation(changes: Partial<typeof address> = {}) {
  useMerchantRegistrationStore.setState({
    selectedLocation: { latitude: 10.3, longitude: 123.9 } as BusinessLocation,
    selectedAddress: { ...address, ...changes },
  });
}

const labels = [
  "Street Address",
  "Unit / Building (Optional)",
  "Barangay",
  "City / Municipality",
  "Province",
];

describe("address details in the location step", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useMerchantRegistrationStore.getState().reset();
  });

  type Screen = Awaited<ReturnType<typeof render>>;

  /** Lists the fields on the page, or in the sheet while it is open. */
  function openFields(screen: Pick<Screen, "queryAllByLabelText">) {
    return labels.filter(
      (label) => screen.queryAllByLabelText(label).length > 0,
    );
  }

  async function openSheet(screen: Screen) {
    await fireEvent.press(screen.getByLabelText("Edit address"));
    return within(screen.getByTestId("address-sheet"));
  }

  async function saveSheet(screen: Screen) {
    await act(async () => {
      fireEvent.press(screen.getByLabelText("Save address"));
    });
  }

  it("shows only the map before a location is pinned", async () => {
    const screen = await render(<LocationStep />);

    expect(
      screen.getByText(
        "Everything else in this step is filled in from your pin.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Address Details")).toBeNull();
    expect(screen.queryByText("Landmarks")).toBeNull();
    expect(openFields(screen)).toEqual([]);

    await fireEvent.press(screen.getByText("Map"));
    expect(router.push).toHaveBeenCalledWith(
      "/(explorer)/merchant-registration/location-picker",
    );
  });

  it("summarizes a detected address and edits it in a sheet", async () => {
    pinLocation();
    const screen = await render(<LocationStep />);

    expect(screen.getByText("Gorordo Avenue")).toBeTruthy();
    expect(screen.getByText("Barangay Lahug · Cebu City, Cebu")).toBeTruthy();
    expect(screen.getByText("Landmarks")).toBeTruthy();
    expect(openFields(screen)).toEqual([]);

    const sheet = await openSheet(screen);
    expect(openFields(sheet)).toEqual(labels);
    await fireEvent.changeText(
      sheet.getByLabelText("Unit / Building (Optional)"),
      " Unit 201 ",
    );
    // The page keeps the previous address until the merchant saves.
    expect(screen.getByText("Gorordo Avenue")).toBeTruthy();
    await saveSheet(screen);

    expect(screen.queryByTestId("address-sheet")).toBeNull();
    expect(screen.getByText("Unit 201, Gorordo Avenue")).toBeTruthy();
    expect(openFields(screen)).toEqual([]);
  });

  it("keeps the previous address when the sheet is closed without saving", async () => {
    pinLocation();
    const screen = await render(<LocationStep />);

    const sheet = await openSheet(screen);
    await fireEvent.changeText(
      sheet.getByLabelText("Street Address"),
      "Salinas Drive",
    );
    await fireEvent.press(screen.getByLabelText("Close without saving"));
    expect(screen.getByText("Gorordo Avenue")).toBeTruthy();

    const reopened = await openSheet(screen);
    expect(reopened.getByDisplayValue("Gorordo Avenue")).toBeTruthy();
  });

  it("opens only a missing detail and keeps it open while it is filled in", async () => {
    pinLocation({ streetAddress: "" });
    const screen = await render(<LocationStep />);

    expect(screen.getByText("No street address yet")).toBeTruthy();
    expect(openFields(screen)).toEqual(["Street Address"]);
    await fireEvent.changeText(
      screen.getByLabelText("Street Address"),
      "Salinas Drive",
    );
    expect(openFields(screen)).toEqual(["Street Address"]);
  });

  it("closes a missing detail after it is filled in through the sheet", async () => {
    pinLocation({ barangay: "" });
    const screen = await render(<LocationStep />);
    await fireEvent.press(screen.getByLabelText("Continue"));
    expect(openFields(screen)).toEqual(["Barangay"]);

    const sheet = await openSheet(screen);
    await fireEvent.changeText(sheet.getByLabelText("Barangay"), "Mabolo");
    await saveSheet(screen);

    expect(screen.getByText("Barangay Mabolo · Cebu City, Cebu")).toBeTruthy();
    expect(openFields(screen)).toEqual([]);
  });

  it("does not save an incomplete address", async () => {
    pinLocation();
    const screen = await render(<LocationStep />);

    const sheet = await openSheet(screen);
    await fireEvent.changeText(sheet.getByLabelText("Street Address"), "Go");
    await saveSheet(screen);
    expect(
      sheet.getByText("Street address must be at least 5 characters."),
    ).toBeTruthy();
    expect(screen.getByText("Gorordo Avenue")).toBeTruthy();

    await fireEvent.changeText(
      sheet.getByLabelText("Street Address"),
      "Salinas Drive",
    );
    await saveSheet(screen);
    expect(screen.getByText("Salinas Drive")).toBeTruthy();
  });

  it("starts over when a new pin brings another address", async () => {
    pinLocation({ barangay: "" });
    const screen = await render(<LocationStep />);
    expect(openFields(screen)).toEqual(["Barangay"]);

    await act(async () => {
      pinLocation({ streetAddress: "Osmeña Boulevard" });
    });
    await waitFor(() =>
      expect(screen.getByText("Osmeña Boulevard")).toBeTruthy(),
    );
    expect(openFields(screen)).toEqual([]);
  });

  it("keeps a detected address closed after an attempt to continue without a pin", async () => {
    const screen = await render(<LocationStep />);
    await fireEvent.press(screen.getByLabelText("Continue"));
    await waitFor(() =>
      expect(screen.getByText("Business location is required.")).toBeTruthy(),
    );

    await act(async () => {
      pinLocation();
    });
    expect(screen.getByText("Gorordo Avenue")).toBeTruthy();
    expect(openFields(screen)).toEqual([]);
  });

  it("shows a missing detail inside the summary when continuing finds a problem", async () => {
    pinLocation({ streetAddress: "Go" });
    const screen = await render(<LocationStep />);
    await fireEvent.press(screen.getByLabelText("Continue"));
    await waitFor(() =>
      expect(
        screen.getByText("Street address must be at least 5 characters."),
      ).toBeTruthy(),
    );
    expect(openFields(screen)).toEqual(["Street Address"]);
  });

  it("keeps the address closed while the application is locked", async () => {
    pinLocation();
    const screen = await render(<LocationStep disabled />);

    expect(
      screen.getByLabelText("Edit address").props.accessibilityState.disabled,
    ).toBe(true);
  });
});
