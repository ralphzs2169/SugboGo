import { zodResolver } from "@hookform/resolvers/zod";
import { act, fireEvent, render } from "@testing-library/react-native";
import { router } from "expo-router";
import { FormProvider, useForm } from "react-hook-form";

import Button from "@/shared/components/Button";
import type {
  BusinessLandmark,
  BusinessLocation,
} from "@/shared/types/BusinessLocation.types";

import { MERCHANT_REGISTRATION_DEFAULT_VALUES } from "../../../constants/registration/defaultValues.constants";
import { useMerchantRegistrationStore } from "../../../stores/merchantRegistrationStore";
import { merchantRegistrationSchema } from "../../../validation/merchantRegistration.schema";
import LandmarksSection from "../landmark/LandmarksSection";
import SelectedLandmarksSection from "../landmark/SelectedLandmarksSection";

jest.mock("expo-router", () => ({
  router: { push: jest.fn() },
  useIsFocused: () => true,
}));
jest.mock("../../../hooks/location-selection/useNearbyLandmarks", () => ({
  __esModule: true,
  default: () => ({ searchNearbyLandmarks: jest.fn() }),
}));
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock("@gorhom/bottom-sheet", () => {
  const { useImperativeHandle, useState } =
    jest.requireActual<typeof import("react")>("react");
  const { ScrollView, TextInput, View } = jest.requireActual("react-native");
  return {
    BottomSheetBackdrop: () => null,
    BottomSheetScrollView: ScrollView,
    BottomSheetTextInput: TextInput,
    BottomSheetModal: ({
      ref,
      onDismiss,
      children,
    }: {
      ref: React.Ref<{ present: () => void; dismiss: () => void }>;
      onDismiss: () => void;
      children: React.ReactNode;
    }) => {
      const [open, setOpen] = useState(false);
      useImperativeHandle(ref, () => ({
        present: () => setOpen(true),
        dismiss: () => {
          setOpen(false);
          onDismiss();
        },
      }));
      return open ? <View testID="landmark-sheet">{children}</View> : null;
    },
  };
});
jest.mock("@/shared/utils/presentBottomSheet.utils", () => ({
  presentBottomSheet: (ref: { current: { present: () => void } }) =>
    ref.current.present(),
}));

const bakery: BusinessLandmark = {
  id: "1",
  name: "Bakery",
  address: "8V5V+W7R, Cebu City",
  latitude: 10.311,
  longitude: 123.9,
  source: "google",
};
const plaza: BusinessLandmark = {
  ...bakery,
  id: "2",
  name: "Roadside plaza",
  latitude: 10.312,
};

function Form({ onValidate }: { onValidate?: (valid: boolean) => void }) {
  const form = useForm({
    resolver: zodResolver(merchantRegistrationSchema),
    defaultValues: {
      ...MERCHANT_REGISTRATION_DEFAULT_VALUES,
      landmarks: useMerchantRegistrationStore.getState().selectedLandmarks,
    },
  });
  return (
    <FormProvider {...form}>
      <LandmarksSection
        registerErrorScrollTarget={() => ({
          ref: () => {},
          onLayout: () => {},
        })}
      />
      <Button
        title="Continue"
        onPress={async () => {
          onValidate?.(await form.trigger("landmarks"));
        }}
      />
      <Button
        title="Continue with address"
        onPress={async () => {
          onValidate?.(await form.trigger(["barangay", "landmarks"]));
        }}
      />
    </FormProvider>
  );
}

type Screen = Awaited<ReturnType<typeof render>>;
const press = (screen: Screen, name: string | RegExp) =>
  fireEvent.press(screen.getByRole("button", { name }));
const arrivalSwitch = (screen: Screen) =>
  screen.getByLabelText("Jeepney visitors arrive here");
const saved = () => useMerchantRegistrationStore.getState().selectedLandmarks;

describe("registration landmark rows and sheet", () => {
  beforeEach(() => {
    useMerchantRegistrationStore.getState().reset();
    useMerchantRegistrationStore
      .getState()
      .setSelectedLandmarks([bakery, plaza]);
    useMerchantRegistrationStore.setState({
      selectedLocation: {
        latitude: 10.31,
        longitude: 123.9,
      } as BusinessLocation,
    });
  });

  it("lists short rows with distance and opens one landmark at a time", async () => {
    const screen = await render(<Form />);
    expect(screen.queryByLabelText(/^Directions from/)).toBeNull();
    expect(screen.queryByText("What to look for")).toBeNull();
    expect(screen.queryByText(bakery.address)).toBeNull();
    expect(screen.getByText("2 of 5")).toBeTruthy();

    await press(screen, "Bakery, 110 m away, Add directions");
    expect(screen.getByLabelText("Directions from Bakery")).toBeTruthy();
    expect(
      screen.queryByLabelText("Directions from Roadside plaza"),
    ).toBeNull();

    await fireEvent.changeText(
      screen.getByLabelText("Directions from Bakery"),
      "Take the stairs.",
    );
    await press(screen, "Done");
    expect(screen.queryByTestId("landmark-sheet")).toBeNull();
    await press(screen, "Bakery, 110 m away, Directions added");
    expect(screen.getByDisplayValue("Take the stairs.")).toBeTruthy();
  });

  it("moves the jeepney arrival between landmarks and keeps every note", async () => {
    useMerchantRegistrationStore.getState().setSelectedLandmarks([
      { ...bakery, access_directions: "Walk to the green gate." },
      { ...plaza, access_directions: "Take the stairs." },
    ]);
    const screen = await render(<Form />);
    const state = () =>
      saved().map((landmark) => [
        Boolean(landmark.is_arrival_point),
        landmark.access_directions,
      ]);

    await press(screen, /^Bakery/);
    await fireEvent(arrivalSwitch(screen), "valueChange", true);
    expect(state()).toEqual([
      [true, "Walk to the green gate."],
      [false, "Take the stairs."],
    ]);
    await press(screen, "Done");
    expect(screen.getByText("Jeepney arrival")).toBeTruthy();

    await press(screen, /^Roadside plaza/);
    expect(
      screen.getByText("Replaces Bakery as the arrival landmark."),
    ).toBeTruthy();
    await fireEvent(arrivalSwitch(screen), "valueChange", true);
    expect(state().map(([isArrival]) => isArrival)).toEqual([false, true]);
    await fireEvent(arrivalSwitch(screen), "valueChange", false);
    expect(state()).toEqual([
      [false, "Walk to the green gate."],
      [false, "Take the stairs."],
    ]);
  });

  it("asks for arrival directions before Done closes the sheet", async () => {
    const screen = await render(<Form />);
    await press(screen, /^Bakery/);
    await fireEvent(arrivalSwitch(screen), "valueChange", true);
    // An untouched starter is not a finished note.
    await press(screen, "What to look for, Bakery");
    const directions = screen.getByLabelText("Directions from Bakery");
    expect(directions).toHaveDisplayValue("Look for ");
    expect(directions).toHaveProp("accessibilityHint", "Required field.");

    await press(screen, "Done");
    expect(directions).toHaveProp(
      "accessibilityHint",
      "Required field. Error: Enter walking directions.",
    );
    await fireEvent.changeText(directions, "Look for the green gate.");
    expect(directions).toHaveProp("accessibilityHint", "Required field.");
    await press(screen, "Done");
    expect(screen.queryByTestId("landmark-sheet")).toBeNull();
  });

  it("explains a blocked Done when the caller cleared its error to empty text", async () => {
    const screen = await render(
      <SelectedLandmarksSection
        selectedLandmarks={[{ ...bakery, is_arrival_point: true }]}
        location={{ latitude: 10.31, longitude: 123.9 }}
        nearbyLandmarksLoadFailed={false}
        directionsErrors={[""]}
        onDirectionsChange={jest.fn()}
        onArrivalChange={jest.fn()}
        onRemove={jest.fn()}
        onRestore={jest.fn()}
        onAddCustom={jest.fn()}
      />,
    );
    await press(screen, /^Bakery/);
    await press(screen, "Done");
    expect(screen.getByText("Enter walking directions.")).toBeTruthy();
  });

  it("reopens the landmark each time saving needs its directions", async () => {
    const onValidate = jest.fn();
    const screen = await render(<Form onValidate={onValidate} />);
    await press(screen, "Continue");
    expect(onValidate).toHaveBeenLastCalledWith(true);

    await press(screen, /^Bakery/);
    await fireEvent(arrivalSwitch(screen), "valueChange", true);
    await press(screen, "Close landmark details");
    expect(
      screen.getByRole("button", { name: /^Bakery.*Directions needed$/ }),
    ).toBeTruthy();

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await press(screen, "Continue");
      expect(onValidate).toHaveBeenLastCalledWith(false);
      expect(screen.getByLabelText("Directions from Bakery")).toHaveProp(
        "accessibilityHint",
        "Required field. Error: Enter walking directions.",
      );
      await press(screen, "Close landmark details");
    }

    await press(screen, /^Bakery/);
    await fireEvent.changeText(
      screen.getByLabelText("Directions from Bakery"),
      "Look for the green gate.",
    );
    await press(screen, "Done");
    await press(screen, "Continue");
    expect(onValidate).toHaveBeenLastCalledWith(true);
    expect(screen.queryByTestId("landmark-sheet")).toBeNull();
  });

  it("only marks the row while another field needs attention first", async () => {
    useMerchantRegistrationStore.getState().setArrivalLandmark("1");
    const onValidate = jest.fn();
    const screen = await render(<Form onValidate={onValidate} />);
    await press(screen, "Continue with address");
    expect(onValidate).toHaveBeenLastCalledWith(false);
    expect(screen.queryByTestId("landmark-sheet")).toBeNull();
    expect(
      screen.getByRole("button", {
        name: /^Bakery.*Enter walking directions\.$/,
      }),
    ).toBeTruthy();
  });

  it("restores a removed landmark in place with its note", async () => {
    const screen = await render(<Form />);
    await press(screen, /^Bakery/);
    await fireEvent.changeText(
      screen.getByLabelText("Directions from Bakery"),
      "Facing the bakery, turn left.",
    );
    await press(screen, "Which way to walk, Bakery");
    expect(screen.getByLabelText("Directions from Bakery")).toHaveDisplayValue(
      "Facing the bakery, turn left.\nWalk toward ",
    );
    await press(screen, "Remove landmark Bakery");
    expect(saved()).toEqual([plaza]);
    expect(screen.queryByTestId("landmark-sheet")).toBeNull();

    await press(screen, "Undo removal of Bakery");
    expect(saved().map(({ name }) => name)).toEqual([
      "Bakery",
      "Roadside plaza",
    ]);
    expect(saved()[0].access_directions).toBe(
      "Facing the bakery, turn left.\nWalk toward ",
    );
    expect(screen.queryByText("Undo")).toBeNull();
  });

  it("does not restore a second arrival landmark or one from an old pin", async () => {
    useMerchantRegistrationStore.getState().setArrivalLandmark("1");
    const screen = await render(<Form />);
    await press(screen, /^Bakery/);
    await press(screen, "Remove landmark Bakery");
    await press(screen, /^Roadside plaza/);
    await fireEvent(arrivalSwitch(screen), "valueChange", true);
    await press(screen, "Close landmark details");
    await press(screen, "Undo removal of Bakery");
    expect(saved().map((landmark) => landmark.is_arrival_point)).toEqual([
      false,
      true,
    ]);

    await press(screen, /^Bakery/);
    await press(screen, "Remove landmark Bakery");
    expect(screen.getByText("Undo")).toBeTruthy();
    await act(async () => {
      useMerchantRegistrationStore.setState({
        selectedLocation: {
          latitude: 10.4,
          longitude: 123.9,
        } as BusinessLocation,
      });
    });
    expect(screen.queryByText("Undo")).toBeNull();
  });

  it("opens the custom picker and explains a full list", async () => {
    const screen = await render(<Form />);
    await press(screen, "Add a landmark");
    expect(router.push).toHaveBeenCalledWith(
      "/(explorer)/merchant-registration/landmarks-picker",
    );
    await act(async () => {
      useMerchantRegistrationStore.getState().setSelectedLandmarks(
        Array.from({ length: 5 }, (_, index) => ({
          ...bakery,
          id: String(index),
        })),
      );
    });
    expect(
      screen.getByRole("button", { name: "Add a landmark" }),
    ).toBeDisabled();
    expect(screen.getByText("5 of 5. Remove one to add another.")).toBeTruthy();
  });
});
