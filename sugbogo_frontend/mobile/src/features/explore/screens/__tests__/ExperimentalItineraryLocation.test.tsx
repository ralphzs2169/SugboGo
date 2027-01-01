import { act, render, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { searchExperimentalItineraries } from "../../api/experimentalItinerary.service";
import { useItinerarySelectionStore } from "../../stores/itinerarySelection.store";
import { useJourneyOriginStore } from "../../stores/journeyOrigin.store";
import ExperimentalItineraryScreen from "../ExperimentalItineraryScreen";

let mockPhone = { latitude: 10.31, longitude: 123.9 };
jest.mock("expo-location", () => ({
  Accuracy: { High: 4 },
  PermissionStatus: { GRANTED: "granted", DENIED: "denied" },
  requestForegroundPermissionsAsync: async () => ({ status: "granted" }),
  getCurrentPositionAsync: async () => ({
    timestamp: Date.now(),
    coords: { ...mockPhone, accuracy: 5 },
  }),
}));
jest.mock("expo-router", () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useNavigation: () => ({ isFocused: () => true }),
}));
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: require("react-native").View,
}));
jest.mock("@/shared/components/AppText", () => require("react-native").Text);
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("../../api/experimentalItinerary.service");
jest.mock("../../hooks/useBusinessDetailSource", () => ({
  __esModule: true,
  default: () => ({ business: null }),
}));

const search = jest.mocked(searchExperimentalItineraries);
/** List where each search started, in order. */
const starts = () => search.mock.calls.map(([, origin]) => origin.latitude);

beforeEach(() => {
  search.mockResolvedValue({
    success: false,
    code: "REQUEST_TIMEOUT",
    message: "",
  });
  useJourneyOriginStore.getState().clearOrigin();
});

it("searches from where the phone is now, never from an earlier location", async () => {
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <ExperimentalItineraryScreen businessId={12} />
    </QueryClientProvider>,
  );
  const choose = (type: "current" | "selected", latitude: number) =>
    act(async () =>
      useJourneyOriginStore
        .getState()
        .confirmOrigin(12, { type, latitude, longitude: 123.9, label: type }),
    );
  await waitFor(() => expect(starts()).toEqual([10.31]));

  // The Explorer moves and confirms the current location again.
  mockPhone = { ...mockPhone, latitude: 10.32 };
  await choose("current", 10.32);
  await waitFor(() => expect(starts()).toEqual([10.31, 10.32]));

  // A chosen place does not replace the location that is read later.
  await choose("selected", 10.4);
  await waitFor(() => expect(starts()).toEqual([10.31, 10.32, 10.4]));
  mockPhone = { ...mockPhone, latitude: 10.33 };
  await choose("current", 10.33);
  await waitFor(() => expect(starts()).toEqual([10.31, 10.32, 10.4, 10.33]));

  // Searching again, such as after a journey expires, reads the location too.
  mockPhone = { ...mockPhone, latitude: 10.34 };
  await act(async () => useItinerarySelectionStore.getState().restart());
  await waitFor(() =>
    expect(starts()).toEqual([10.31, 10.32, 10.4, 10.33, 10.34]),
  );
});
