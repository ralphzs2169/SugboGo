import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render } from "@testing-library/react-native";
import { FormProvider, useForm } from "react-hook-form";

import type {
  BusinessLandmark,
  BusinessLocation,
} from "@/shared/types/BusinessLocation.types";
import { MERCHANT_REGISTRATION_DEFAULT_VALUES } from "../../../constants/registration/defaultValues.constants";
import { useMerchantRegistrationStore } from "../../../stores/merchantRegistrationStore";
import BusinessLocationStep from "../steps/BusinessLocationStep";

jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("expo-router", () => ({
  router: { push: jest.fn() },
  useIsFocused: () => true,
}));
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
jest.mock("../location/LocationPickerMap", () => () => null);
jest.mock("../location/BarangaySelect", () => () => null);
jest.mock("../DuplicateBusinessWarning", () => () => null);

const names = ["Church", "Plaza", "Market"];
const landmarks: BusinessLandmark[] = names.map((name, index) => ({
  id: `landmark-${index}`,
  name,
  address: "Cebu City",
  latitude: 10.3,
  longitude: 123.9,
  source: "google",
}));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, gcTime: Infinity },
    mutations: { gcTime: Infinity },
  },
});

function LocationStep() {
  const form = useForm({ defaultValues: MERCHANT_REGISTRATION_DEFAULT_VALUES });
  return (
    <QueryClientProvider client={queryClient}>
      <FormProvider {...form}>
        <BusinessLocationStep
          registerErrorScrollTarget={() => ({
            ref: () => {},
            onLayout: () => {},
          })}
        />
      </FormProvider>
    </QueryClientProvider>
  );
}

function savedNotes() {
  return useMerchantRegistrationStore
    .getState()
    .selectedLandmarks.map((landmark) => landmark.access_directions ?? "");
}

describe("landmark notes in the location step", () => {
  beforeEach(() => {
    useMerchantRegistrationStore.getState().reset();
    useMerchantRegistrationStore.setState({
      selectedLocation: {
        latitude: 10.3,
        longitude: 123.9,
      } as BusinessLocation,
      selectedLandmarks: landmarks,
    });
  });

  async function writeNote(
    screen: Awaited<ReturnType<typeof render>>,
    name: string,
    note: string,
  ) {
    await fireEvent.press(
      screen.getByRole("button", { name: new RegExp(`^${name}`) }),
    );
    await fireEvent.changeText(
      screen.getByLabelText(`Directions from ${name}`),
      note,
    );
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
  }

  it("shows every landmark without opening a note box", async () => {
    const screen = await render(<LocationStep />);

    for (const name of names) expect(screen.getByText(name)).toBeTruthy();
    expect(screen.getAllByText("Add directions")).toHaveLength(3);
    expect(screen.queryByLabelText(/^Directions from/)).toBeNull();
    expect(screen.queryByText("Jeepney arrival")).toBeNull();
  });

  it("keeps a separate note for each landmark", async () => {
    const screen = await render(<LocationStep />);

    await writeNote(screen, "Church", "Take the alley");
    await writeNote(screen, "Market", "Cross the road");

    expect(savedNotes()).toEqual(["Take the alley", "", "Cross the road"]);
    expect(screen.getAllByText("Directions added")).toHaveLength(2);
  });

  it("marks only the arrival landmark as needing directions", async () => {
    useMerchantRegistrationStore.getState().setArrivalLandmark("landmark-1");
    const screen = await render(<LocationStep />);

    expect(screen.getAllByText("Jeepney arrival")).toHaveLength(1);
    expect(screen.getAllByText("Directions needed")).toHaveLength(1);
    expect(screen.getAllByText("Add directions")).toHaveLength(2);
  });
});
