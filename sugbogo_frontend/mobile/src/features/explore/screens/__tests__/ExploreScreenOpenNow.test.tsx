import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import * as Location from "expo-location";
import type { LocationObject } from "expo-location";
import { Alert } from "react-native";

import ExploreScreen from "../ExploreScreen";
import useOpenNowBusinesses from "../../hooks/useOpenNowBusinesses";

const mockPush = jest.fn();
const mockRefreshLocation = jest.fn();
const mockRefreshAtLocation = jest.fn(async () => undefined);
const mockQueryClient = {
  refetchQueries: jest.fn(async () => undefined),
  cancelQueries: jest.fn(async () => undefined),
};
const mockLocation = {
  coords: { latitude: 10.33, longitude: 123.9, accuracy: 15 },
} as LocationObject;
const nextLocation = {
  coords: { latitude: 10.328, longitude: 123.907, accuracy: 10 },
} as LocationObject;
let mockCurrentLocation: LocationObject | null = mockLocation;
let mockLocationStatus = "available";
let mockLocationError: Error | null = null;
let mockIsRefreshingLocation = false;

jest.mock("../../api/exploreBusiness.service", () => ({}));
jest.mock("expo-location", () => ({ getLastKnownPositionAsync: jest.fn() }));

jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    jest.requireActual("react").useEffect(effect, [effect]);
  },
  router: { push: (...args: unknown[]) => mockPush(...args) },
}));
jest.mock("@tanstack/react-query", () => ({
  ...jest.requireActual("@tanstack/react-query"),
  hashKey: jest.requireActual("@tanstack/react-query").hashKey,
  useQueryClient: () => mockQueryClient,
}));
jest.mock("@/shared/hooks/useTabBarSpacing", () => ({
  useTabBarSpacing: () => 0,
}));
jest.mock("@/shared/hooks/useUserLocation", () => () => ({
  location: mockCurrentLocation,
  status: mockLocationStatus,
  error: mockLocationError,
  isRefreshingLocation: mockIsRefreshingLocation,
  refreshLocation: mockRefreshLocation,
}));

beforeEach(() => {
  mockCurrentLocation = mockLocation;
  mockLocationStatus = "available";
  mockLocationError = null;
  mockIsRefreshingLocation = false;
});
jest.mock("../../hooks/useOpenNowBusinesses", () => ({
  __esModule: true,
  default: jest.fn(() => ({
    businesses: [],
    refreshAtLocation: mockRefreshAtLocation,
  })),
}));
jest.mock("../../hooks/useBusinessImpressions", () => () => ({
  onViewportLayout: jest.fn(),
  onVerticalScroll: jest.fn(),
}));
jest.mock("../../hooks/useDiscoveryFeed", () => ({
  __esModule: true,
  default: () => ({ businesses: [] }),
  DISCOVERY_FEED_QUERY_KEY: ["discovery"],
}));
jest.mock("../../hooks/useExploreFilterOptions", () => () => ({
  options: { clusters: [] },
}));
jest.mock("../../components/ExploreTopBar", () => () => null);
jest.mock("../../components/hidden-gems/HiddenGemsSection", () => () => null);
jest.mock("../../components/interests/UserInterestsSection", () => () => null);
jest.mock(
  "../../components/new-businesses/NewBusinessesSection",
  () => () => null,
);
jest.mock(
  "../../components/explore-by-specialty/ExploreBySpecialtySection",
  () => () => null,
);
jest.mock(
  "../../components/discovery-shortcuts/DiscoveryShortcutsSection",
  () => () => null,
);
jest.mock("../../components/open-now/OpenNowBusinessesSection", () => {
  const { Text } = jest.requireActual("react-native");
  return function MockSection({
    userLocation,
    isLocating,
    locationIssue,
    isUsingLastLocation,
    onResolveLocation,
    onBusinessPress,
  }: {
    userLocation: LocationObject | null;
    isLocating: boolean;
    locationIssue: string | null;
    onResolveLocation: () => void;
    isUsingLastLocation: boolean;
    onBusinessPress: (id: number, distance: number, accuracy: number) => void;
  }) {
    return (
      <>
        <Text>{userLocation?.coords.latitude}</Text>
        {isLocating && <Text>Locating</Text>}
        {locationIssue && (
          <Text onPress={onResolveLocation}>Location {locationIssue}</Text>
        )}
        {!isLocating && !locationIssue && !userLocation && (
          <Text>Section gap</Text>
        )}
        {isUsingLastLocation && <Text>Using last location</Text>}
        <Text onPress={() => onBusinessPress(42, 0.65, 15)}>
          Open nearby place
        </Text>
      </>
    );
  };
});

it("waits for fresh coordinates before requesting nearby businesses", async () => {
  let resolveLocation!: (value: unknown) => void;
  mockRefreshLocation.mockReturnValue(
    new Promise((resolve) => {
      resolveLocation = resolve;
    }),
  );
  const screen = await render(<ExploreScreen />);
  let refresh!: Promise<void>;
  await act(async () => {
    refresh = screen
      .getByTestId("explore-discovery-scroll")
      .props.refreshControl.props.onRefresh();
  });
  expect(mockRefreshAtLocation).not.toHaveBeenCalled();
  expect(mockQueryClient.refetchQueries).toHaveBeenCalledTimes(6);
  expect(mockQueryClient.refetchQueries).toHaveBeenCalledWith({
    queryKey: ["explore-filter-options"],
  });
  expect(
    screen.getByTestId("explore-discovery-scroll").props.refreshControl.props
      .refreshing,
  ).toBe(true);

  await act(async () => {
    resolveLocation({
      status: "available",
      location: nextLocation,
      error: null,
    });
    await refresh;
  });

  expect(mockRefreshAtLocation).toHaveBeenCalledWith(nextLocation);
  expect(screen.getByText("10.328")).toBeTruthy();
  expect(useOpenNowBusinesses).toHaveBeenLastCalledWith(nextLocation, true);
  expect(mockRefreshAtLocation).toHaveBeenCalledTimes(1);
  expect(
    screen.getByTestId("explore-discovery-scroll").props.refreshControl.props
      .refreshing,
  ).toBe(false);
});

it("updates nearby coordinates when a shared location changes while Explore remains mounted", async () => {
  const screen = await render(<ExploreScreen />);
  await waitFor(() =>
    expect(useOpenNowBusinesses).toHaveBeenLastCalledWith(mockLocation, true),
  );
  mockCurrentLocation = nextLocation;
  await screen.rerender(<ExploreScreen />);
  await waitFor(() =>
    expect(useOpenNowBusinesses).toHaveBeenLastCalledWith(nextLocation, true),
  );
  expect(mockRefreshAtLocation).not.toHaveBeenCalled();
});

it("resumes nearby updates without waiting for a slower independent refresh", async () => {
  let resolveIndependent!: () => void;
  mockQueryClient.refetchQueries.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      resolveIndependent = resolve;
    }),
  );
  mockRefreshLocation.mockResolvedValue({
    status: "available",
    location: nextLocation,
    error: null,
  });
  const screen = await render(<ExploreScreen />);
  let refresh!: Promise<void>;
  await act(async () => {
    refresh = screen
      .getByTestId("explore-discovery-scroll")
      .props.refreshControl.props.onRefresh();
  });
  await waitFor(() =>
    expect(useOpenNowBusinesses).toHaveBeenLastCalledWith(nextLocation, true),
  );
  expect(mockRefreshAtLocation).toHaveBeenCalledTimes(1);
  expect(
    screen.getByTestId("explore-discovery-scroll").props.refreshControl.props
      .refreshing,
  ).toBe(true);
  await act(async () => {
    resolveIndependent();
    await refresh;
  });
  expect(
    screen.getByTestId("explore-discovery-scroll").props.refreshControl.props
      .refreshing,
  ).toBe(false);
});

it("clears retained nearby coordinates if explicit refresh reports permission denied", async () => {
  mockRefreshLocation.mockResolvedValue({
    status: "denied",
    location: null,
    error: null,
  });
  const screen = await render(<ExploreScreen />);
  await act(async () => {
    await screen
      .getByTestId("explore-discovery-scroll")
      .props.refreshControl.props.onRefresh();
  });
  expect(useOpenNowBusinesses).toHaveBeenLastCalledWith(null, true);
  expect(mockRefreshAtLocation).not.toHaveBeenCalled();
  expect(screen.queryByText("Using last location")).toBeNull();
});

it("finishes refresh after independent and nearby failures and allows another refresh", async () => {
  mockQueryClient.refetchQueries.mockRejectedValueOnce(new Error("Offline"));
  mockRefreshAtLocation.mockRejectedValueOnce(
    new Error("Availability unavailable"),
  );
  mockRefreshLocation.mockResolvedValue({
    status: "unavailable",
    location: null,
    error: new Error("GPS"),
  });
  const screen = await render(<ExploreScreen />);
  for (let index = 0; index < 2; index += 1) {
    await act(async () => {
      await screen
        .getByTestId("explore-discovery-scroll")
        .props.refreshControl.props.onRefresh();
    });
    expect(
      screen.getByTestId("explore-discovery-scroll").props.refreshControl.props
        .refreshing,
    ).toBe(false);
  }
  expect(mockRefreshLocation).toHaveBeenCalledTimes(2);
});

it("keeps nearby results when the location expires and warns only after a failed update", async () => {
  const screen = await render(<ExploreScreen />);
  await waitFor(() => expect(screen.getByText("10.33")).toBeTruthy());

  mockCurrentLocation = null;
  mockLocationStatus = "unavailable";
  await screen.rerender(<ExploreScreen />);
  expect(screen.getByText("10.33")).toBeTruthy();
  expect(screen.queryByText("Using last location")).toBeNull();
  expect(mockRefreshLocation).not.toHaveBeenCalled();

  mockLocationError = new Error("Location update failed");
  await screen.rerender(<ExploreScreen />);
  expect(screen.getByText("Using last location")).toBeTruthy();

  mockCurrentLocation = mockLocation;
  mockLocationStatus = "available";
  mockLocationError = null;
  await screen.rerender(<ExploreScreen />);
  expect(screen.queryByText("Using last location")).toBeNull();
});

it("keeps the last successful location and labels it after a pull-to-refresh location failure", async () => {
  mockRefreshLocation.mockResolvedValue({
    status: "unavailable",
    location: null,
    error: new Error("GPS"),
  });
  const screen = await render(<ExploreScreen />);
  await waitFor(() => expect(screen.getByText("10.33")).toBeTruthy());
  await act(async () => {
    await screen
      .getByTestId("explore-discovery-scroll")
      .props.refreshControl.props.onRefresh();
  });

  expect(mockRefreshAtLocation).toHaveBeenCalledWith(mockLocation);
  expect(screen.getByText("Using last location")).toBeTruthy();
});

it("opens the existing business profile with discovery source and distance", async () => {
  const screen = await render(<ExploreScreen />);
  await fireEvent.press(screen.getByText("Open nearby place"));
  await fireEvent.press(screen.getByText("Open nearby place"));
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/(explorer)/business/[businessId]",
    params: {
      businessId: "42",
      profileSource: "EXPLORE_DISCOVERY",
      previewQueryHash: '["explore-open-now",10.33,123.9]',
      distance: "0.65",
      distanceAccuracy: "15",
    },
  });
});

it.each(["denied", "unavailable"])(
  "explains a %s location and retries on request",
  async (status) => {
    mockCurrentLocation = null;
    mockLocationStatus = status;
    mockRefreshLocation.mockResolvedValue({
      status,
      location: null,
      error: null,
    });
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const screen = await render(<ExploreScreen />);

    await fireEvent.press(screen.getByText(`Location ${status}`));
    await waitFor(() => expect(mockRefreshLocation).toHaveBeenCalledTimes(1));
    expect(alert).toHaveBeenCalledTimes(status === "denied" ? 1 : 0);
    alert.mockRestore();
  },
);

describe("while the first precise location is slow", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockCurrentLocation = null;
    mockLocationStatus = "loading";
    mockIsRefreshingLocation = true;
  });
  afterEach(() => jest.useRealTimers());

  it("searches with a recent fix, then switches to the precise one", async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValue(mockLocation);
    const screen = await render(<ExploreScreen />);
    expect(screen.getByText("Locating")).toBeTruthy();
    expect(Location.getLastKnownPositionAsync).not.toHaveBeenCalled();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(5_000);
    });
    expect(screen.getByText("10.33")).toBeTruthy();
    expect(useOpenNowBusinesses).toHaveBeenLastCalledWith(mockLocation, true);

    mockCurrentLocation = nextLocation;
    mockLocationStatus = "available";
    mockIsRefreshingLocation = false;
    await screen.rerender(<ExploreScreen />);
    expect(screen.getByText("10.328")).toBeTruthy();
    expect(screen.queryByText("Section gap")).toBeNull();
    expect(screen.queryByText("Using last location")).toBeNull();
  });

  it("keeps waiting when there is no recent fix", async () => {
    jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValue(null);
    const screen = await render(<ExploreScreen />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5_000);
    });
    expect(screen.getByText("Locating")).toBeTruthy();
  });
});
