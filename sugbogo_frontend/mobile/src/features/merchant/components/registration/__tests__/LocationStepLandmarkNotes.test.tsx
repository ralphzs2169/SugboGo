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
jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));
jest.mock(
  "@/shared/components/bottom-sheets/SelectionBottomSheet",
  () => () => null,
);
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

  it("shows a note box for every landmark before an arrival one is chosen", async () => {
    const screen = await render(<LocationStep />);

    for (const name of names) {
      expect(screen.getByLabelText(`Directions from ${name}`)).toBeTruthy();
    }
    expect(
      screen.getAllByText("Directions from this landmark (optional)"),
    ).toHaveLength(3);
    expect(screen.queryByText("Jeepney arrival")).toBeNull();
  });

  it("keeps a separate note for each landmark", async () => {
    const screen = await render(<LocationStep />);

    await fireEvent.changeText(
      screen.getByLabelText("Directions from Church"),
      "Take the alley",
    );
    await fireEvent.changeText(
      screen.getByLabelText("Directions from Market"),
      "Cross the road",
    );

    expect(savedNotes()).toEqual(["Take the alley", "", "Cross the road"]);
    expect(screen.getByDisplayValue("Take the alley")).toBeTruthy();
    expect(screen.getByDisplayValue("Cross the road")).toBeTruthy();
  });

  it("marks only the arrival landmark and keeps the other notes optional", async () => {
    useMerchantRegistrationStore.getState().setArrivalLandmark("landmark-1");
    const screen = await render(<LocationStep />);

    expect(screen.getAllByText("Jeepney arrival")).toHaveLength(1);
    expect(
      screen.getAllByText("Directions from this landmark (optional)"),
    ).toHaveLength(2);
    expect(screen.getByLabelText("Directions from Plaza")).toBeTruthy();
  });
});
