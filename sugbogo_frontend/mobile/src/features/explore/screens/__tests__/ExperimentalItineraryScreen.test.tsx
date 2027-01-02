import JeepneyRouteContextCard from "../../components/getting-there/jeepney-guidance/jeep-guide-map/JeepneyRouteContextCard";
import { sharesTransferArea } from "../../components/getting-there/JourneyTimeline";
import {
  act,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { openGoogleMapsWalkingDirections } from "../../services/googleMapsHandoff.service";

import ItineraryJourneyScreen from "../../screens/ItineraryJourneyScreen";
import { useItinerarySelectionStore } from "../../stores/itinerarySelection.store";
import { router } from "expo-router";
import WalkingMapRoute from "@/app/(explorer)/business/[businessId]/walking-map";
import JourneyRoute from "@/app/(explorer)/business/[businessId]/journey-map";
import BusinessLayout from "@/app/(explorer)/business/[businessId]/_layout";
import { AccessibilityInfo, AppState, BackHandler } from "react-native";
import {
  journeyLabels,
  accessPoint,
  PADDING_SETTLE_MS,
} from "../../components/getting-there/ExperimentalItineraryMap";
import ExperimentalItinerariesRoute from "@/app/(explorer)/business/[businessId]/experimental-itineraries";
import { useJourneyOriginStore } from "../../stores/journeyOrigin.store";

import {
  getExperimentalItinerary,
  getItineraryWalkingPath,
  searchExperimentalItineraries,
} from "../../api/experimentalItinerary.service";
import type {
  ItineraryAccess,
  ItineraryDetail,
  ItinerarySearchResult,
  ItineraryWalk,
  TransferLimit,
} from "../../types/experimentalItinerary.types";

jest.mock("expo-router", () => {
  const { Text } = require("react-native");
  return {
    Redirect: () => <Text>Experiment disabled</Text>,
    Stack: Object.assign(({ children }: any) => <>{children}</>, {
      Screen: (props: any) => (
        <Text
          testID={props.name ?? "route-screen-options"}
          options={props.options}
        />
      ),
    }),
    router: { push: jest.fn(), back: jest.fn() },
    useIsFocused: () => true,
    useNavigation: () => ({ isFocused: () => mockScreenFocused }),
    useLocalSearchParams: () => ({ businessId: "12" }),
  };
});
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: require("react-native").View,
  useSafeAreaInsets: () => ({ top: 24, bottom: 12, left: 0, right: 0 }),
}));
jest.mock("react-native-maps", () => {
  const { View } = require("react-native");
  return {
    __esModule: true,
    default: require("react").forwardRef((props: any, ref: any) => {
      require("react").useImperativeHandle(ref, () => ({
        fitToCoordinates: mockFit,
        pointForCoordinate: async (point: any) => mockProject(point),
      }));
      return <View {...props} />;
    }),
    Marker: View,
    Polyline: View,
    PROVIDER_GOOGLE: "google",
  };
});
jest.mock("@/shared/hooks/useUserLocation", () => ({
  __esModule: true,
  default: () => ({
    status: mockLocationStatus,
    ...(mockLocationStatus === "available"
      ? mockDeviceLocation
      : { latitude: null, longitude: null }),
    refreshLocation: mockRefreshLocation,
  }),
}));
jest.mock("@/shared/components/AppText", () => require("react-native").Text);
jest.mock("@/shared/components/MapMarker", () => () => null);
jest.mock("@/shared/components/DottedTimelineConnector", () => () => null);
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("../../api/experimentalItinerary.service");
jest.mock("../../hooks/useBusinessDetailSource", () => ({
  __esModule: true,
  default: () => ({
    business: {
      business_name: "Fixture business",
      display_cover_photo_url: "https://example.com/business.jpg",
      location: { address: "Fixture address" },
    },
  }),
}));
jest.mock("../../services/googleMapsHandoff.service", () => ({
  openGoogleMapsWalkingDirections: jest.fn(),
}));

const mockFit = jest.fn();
/** Place the fixture trip across the middle of a 390 x 844 map. */
let mockZoom = 1;
const mockProject = (point: { latitude: number; longitude: number }) => ({
  x: 100 + (point.longitude - 123.9) * 3_800 * mockZoom,
  y: 500 - (point.latitude - 10.31) * 20_000 * mockZoom,
});
const mockScrollTo = jest.fn();
jest.mock("@gorhom/bottom-sheet", () => {
  const React = require("react");
  const { View } = require("react-native");
  return {
    __esModule: true,
    default: React.forwardRef((props: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({ snapToIndex: jest.fn() }));
      return <View {...props} testID="persistent-sheet" />;
    }),
    BottomSheetScrollView: React.forwardRef((props: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({ scrollTo: mockScrollTo }));
      return <View {...props} />;
    }),
  };
});

const origin = { latitude: 10.31, longitude: 123.9 };
let mockDeviceLocation = origin;
let mockLocationStatus = "available";
let mockScreenFocused = true;
const mockRefreshLocation = jest.fn();
const destination = { latitude: 10.32, longitude: 123.95 };
const walk: ItineraryWalk = {
  from: origin,
  to: destination,
  status: "available",
  diagnostic_code: null,
  straight_line_distance_meters: 10,
  mapped_distance_meters: 80,
  duration_seconds: 60,
  encoded_polyline: "_p~iF~ps|U_ulLnnqC",
  provider_start: origin,
  provider_end: destination,
  source: "google_routes",
  warnings: ["Mocked warning"],
};
const access: ItineraryAccess = {
  route_position: { ...origin, fraction: 0.2 },
  access_coordinate: origin,
  coordinate_status: "provisional",
  permission: "unknown",
  passenger_location_verified: false,
  landmark: {
    name: "Sample hall",
    place_id: "place",
    address: "Sample road",
    location: destination,
    distance_meters: 20,
    source: "google_places",
    attributions: [{ name: "Local source", url: "https://example.com" }],
  },
};
const totals = {
  mapped_walking_distance_meters: 320,
  straight_line_walking_distance_meters: 90,
  ride_distance_meters: 3000,
  transfer_penalty_meters: 200,
  ranking_cost_meters: 520,
  estimated_minutes: 38,
};

function detailFor(transferCount: TransferLimit): ItineraryDetail {
  return {
    business_id: 12,
    origin,
    destination,
    max_transfers: transferCount,
    rank: 1,
    transfer_count: transferCount,
    route_alignment_status: "unreviewed",
    passenger_access_verified: false,
    passenger_ready: false,
    has_blocking_evidence: false,
    access_walk: walk,
    egress_walk: walk,
    ride_legs: Array.from({ length: transferCount + 1 }, (_, index) => ({
      variant_id: index + 1,
      geometry_revision: "revision",
      route_code: `J${index + 1}`,
      route_alignment_status: "unreviewed",
      route_provenance: null,
      direction: { from: `Start ${index + 1}`, toward: `End ${index + 1}` },
      boarding: { ...access },
      alighting: { ...access },
      ride_distance_meters: 1000,
      geometry: [origin, destination],
    })),
    transfers: Array.from({ length: transferCount }, (_, index) => ({
      from_variant_id: index + 1,
      to_variant_id: index + 2,
      validation_status: "provisional",
      passenger_access_verified: false,
      passenger_ready: false,
      centerline_gap_meters: 5,
      alighting_route_fraction: 0.9,
      boarding_route_fraction: 0.1,
      walk,
    })),
    totals,
  };
}

function resultsFor(detail: ItineraryDetail): ItinerarySearchResult {
  return {
    business_id: detail.business_id,
    origin: detail.origin,
    destination: detail.destination,
    max_transfers: detail.max_transfers,
    reason: null,
    coverage: {
      incomplete_reason: null,
      variants_excluded_by_spatial_validation: 0,
      geometric_candidates_considered: 2,
      geometric_candidates_truncated: false,
      candidates_evaluated: 1,
      alternatives_unchecked: true,
      walking_checks_deferred: false,
    },
    options: [
      {
        ...totals,
        rank: 1,
        transfer_count: detail.transfer_count,
        route_alignment_status: detail.route_alignment_status,
        passenger_access_verified: detail.passenger_access_verified,
        passenger_ready: detail.passenger_ready,
        has_blocking_evidence: false,
        selection: "signed-selection",
        route_sequence: detail.ride_legs.map((ride) => ride.route_code),
        walking_statuses: ["available"],
      },
    ],
  };
}

function renderRoute() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ExperimentalItinerariesRoute />
    </QueryClientProvider>,
  );
}

const previousFlag = process.env.EXPO_PUBLIC_EXPERIMENTAL_ITINERARIES_ENABLED;
beforeEach(() => {
  mockDeviceLocation = origin;
  mockLocationStatus = "available";
  mockScreenFocused = true;
  mockRefreshLocation.mockResolvedValue(undefined);
  // Resetting mocks after each test also clears the React Native defaults that skeletons read.
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
  jest
    .mocked(AccessibilityInfo.addEventListener)
    .mockReturnValue({ remove: jest.fn() } as never);
  jest
    .mocked(AppState.addEventListener)
    .mockReturnValue({ remove: jest.fn() } as never);
  process.env.EXPO_PUBLIC_EXPERIMENTAL_ITINERARIES_ENABLED = "true";
  process.env.EXPO_PUBLIC_EXPERIMENTAL_IOS_MAPS_API_KEY = "test";
  useJourneyOriginStore.getState().clearOrigin();
  useItinerarySelectionStore.setState({ selected: null });
});
afterEach(() => {
  if (previousFlag === undefined)
    delete process.env.EXPO_PUBLIC_EXPERIMENTAL_ITINERARIES_ENABLED;
  else process.env.EXPO_PUBLIC_EXPERIMENTAL_ITINERARIES_ENABLED = previousFlag;
  jest.resetAllMocks();
});
function renderDetail(map = false) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      {map ? <JourneyRoute /> : <ItineraryJourneyScreen businessId={12} />}
    </QueryClientProvider>,
  );
}

it.each([0, 1, 2] as const)(
  "opens the map directly for %i transfers with a collapsed sheet",
  async (count) => {
    const detail = detailFor(count);
    detail.max_transfers = 2;
    detail.transfers.forEach((t) => {
      t.walk = { ...walk, straight_line_distance_meters: 0 };
    });
    const result = resultsFor(detail);
    result.coverage.incomplete_reason = "candidate_budget";
    result.coverage.variants_outside_graph = [9];
    jest
      .mocked(searchExperimentalItineraries)
      .mockResolvedValue({ success: true, message: "", data: result });
    jest
      .mocked(getExperimentalItinerary)
      .mockResolvedValue({ success: true, message: "", data: detail });
    const options = await renderRoute();
    await fireEvent.press(
      await options.findByRole("button", { name: /Open J1/ }),
    );
    expect(router.push).toHaveBeenCalledWith({
      pathname: "/(explorer)/business/[businessId]/journey-map",
      params: { businessId: 12 },
    });
    const screen = await renderDetail(true);
    const map = await screen.findByTestId("experimental-itinerary-map");
    expect(screen.getAllByTestId(/^itinerary-ride-/)).toHaveLength(count + 1);
    expect(screen.getByTestId("itinerary-ride-0").props.strokeColor).toBe(
      "#F27F0D",
    );
    if (count)
      expect(screen.getByTestId("itinerary-ride-1").props.strokeColor).toBe(
        "#2693FF",
      );
    expect(map.props.showsUserLocation).toBe(true);
    const sheet = screen.getByTestId("persistent-sheet");
    expect(sheet.props.enableDynamicSizing).toBe(false);
    expect(sheet.props.snapPoints).toHaveLength(2);
    expect(screen.getByText("About 38 min")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Show journey steps/ }).props
        .accessibilityState,
    ).toEqual({ expanded: false });
    // The results list already says this.
    expect(screen.queryByTestId("itinerary-search-coverage")).toBeNull();
    expect(screen.getByText("Going to")).toBeTruthy();
    expect(screen.getByText("Fixture business")).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "Back to journeys" }),
    ).toHaveLength(1);
    expect(map.props.googleMapId).toBeUndefined();
    expect(map.props.customMapStyle).toBeDefined();
    expect(
      screen.getByTestId("route-screen-options").props.options.headerShown,
    ).toBe(false);
    expect(map.props.mapPadding).toBeUndefined();
    await fireEvent(map, "onLayout", {
      nativeEvent: { layout: { width: 390, height: 844 } },
    });
    expect(
      screen.getByTestId("experimental-itinerary-map").props.mapPadding,
    ).toBeUndefined();
    await fireEvent(map, "onMapReady");
    expect(
      screen.getByTestId("experimental-itinerary-map").props.mapPadding.bottom,
    ).toBeGreaterThan(0);
    await waitFor(() => expect(mockFit).toHaveBeenCalled());
    const fitCount = mockFit.mock.calls.length;
    await fireEvent(map, "onRegionChangeComplete");
    expect(mockFit).toHaveBeenCalledTimes(fitCount);
    await fireEvent.press(
      screen.getByRole("button", { name: /Show journey steps/ }),
    );
    expect(screen.getAllByTestId(/^solid-ride-/)).toHaveLength(count + 1);
    expect(screen.queryAllByTestId(/^dotted-transfer-/)).toHaveLength(count);
    await fireEvent.press(screen.getByRole("button", { name: /^Ride J1\./ }));
    expect(screen.getByTestId("itinerary-ride-0").props.strokeWidth).toBe(9);
    await waitFor(() => expect(mockFit).toHaveBeenCalled());
    // The open sheet leaves this note out to show more steps.
    expect(screen.queryByText("Estimated time without traffic")).toBeNull();
    expect(
      screen.getByText("Wait and cross only where it is safe."),
    ).toBeTruthy();
    expect(screen.queryByText("Before you ride")).toBeNull();
    await fireEvent.press(
      screen.getByRole("button", { name: /Hide journey steps/ }),
    );
    expect(
      screen.getByRole("button", { name: /Show journey steps/ }),
    ).toBeTruthy();
    expect(mockScrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
    await fireEvent.press(
      screen.getByRole("button", { name: "Back to journeys" }),
    );
    expect(router.back).toHaveBeenCalled();
    expect(searchExperimentalItineraries).toHaveBeenCalledTimes(1);
    expect(getExperimentalItinerary).toHaveBeenCalledTimes(1);
    expect(options.getByRole("button", { name: /Open J1/ })).toBeTruthy();
  },
);
it("anchors bubble context to access points and supplies missing-landmark fallbacks", () => {
  const detail = detailFor(2);
  expect(accessPoint(journeyLabels(detail)[0].access)).toEqual(origin);
  expect(journeyLabels(detail)[0].access.landmark?.location).toEqual(
    destination,
  );
  detail.ride_legs.forEach((ride) => {
    ride.boarding = { ...ride.boarding, landmark: null };
    ride.alighting = { ...ride.alighting, landmark: null };
  });
  expect(
    journeyLabels(detail).map(({ action, routeCode }) => [action, routeCode]),
  ).toEqual([
    ["Board", "J1"],
    ["Transfer to", "J2"],
    ["Transfer to", "J3"],
    ["Get off", null],
  ]);
});
it("handles a stale signed selection without another search", async () => {
  const detail = detailFor(0);
  useItinerarySelectionStore.getState().select({
    businessId: 12,
    search: resultsFor(detail),
    token: "stale",
    destinationName: "Fixture",
  });
  jest.mocked(getExperimentalItinerary).mockResolvedValue({
    success: false,
    code: "EXPIRED_ITINERARY",
    message: "Search again",
  });
  const screen = await renderDetail();
  await screen.findByText("These journeys are out of date");
  expect(
    screen.getByText("Search again to see the latest ones."),
  ).toBeTruthy();
  expect(screen.queryByTestId("itinerary-search-coverage")).toBeNull();
  expect(searchExperimentalItineraries).not.toHaveBeenCalled();
});
it("retains reviewed labels and renders missing landmarks safely", async () => {
  const detail = detailFor(0);
  detail.ride_legs[0].route_alignment_status = "reviewed";
  detail.ride_legs[0].boarding.landmark = null;
  detail.ride_legs[0].alighting.landmark = null;
  useItinerarySelectionStore.getState().select({
    businessId: 12,
    search: resultsFor(detail),
    token: "reviewed",
    destinationName: "Fixture",
    detail,
  });
  const screen = await renderDetail();
  await screen.findByText("Toward End 1");
  expect(screen.getByText("Walk to the boarding spot")).toBeTruthy();
  expect(getExperimentalItinerary).not.toHaveBeenCalled();
});

it("keeps automatic search failure retryable", async () => {
  jest.mocked(searchExperimentalItineraries).mockResolvedValue({
    success: false,
    code: "NETWORK_ERROR",
    message: "Offline",
  });
  const screen = await renderRoute();
  await screen.findByText("Could not search journeys");
  await fireEvent.press(
    screen.getByRole("button", { name: /Could not search journeys.*retry/i }),
  );
  await waitFor(() =>
    expect(searchExperimentalItineraries).toHaveBeenCalledTimes(2),
  );
  expect(getExperimentalItinerary).not.toHaveBeenCalled();
});

it.each([
  [
    { code: "RATE_LIMIT_EXCEEDED", errors: { retry_after: 40 } },
    /several requests in a short time\. Please try again in 40 seconds\./,
  ],
  [{ code: "NETWORK_ERROR" }, /Check your internet connection/],
  [{ code: "REQUEST_TIMEOUT" }, /longer than usual/],
  [{ code: "ITINERARY_GRAPH_UNAVAILABLE" }, /routes are temporarily/],
  [{ code: null }, /Something went wrong on our side/],
])("says why a request failed: %j", async (failure, text) => {
  const response = { success: false, message: "", ...failure } as never;
  jest.mocked(searchExperimentalItineraries).mockResolvedValue(response);
  const search = await renderRoute();
  expect(await search.findByText(text)).toBeTruthy();
  await search.unmount();

  jest.mocked(getExperimentalItinerary).mockResolvedValue(response);
  useItinerarySelectionStore.getState().select({
    businessId: 12,
    search: resultsFor(detailFor(0)),
    token: "failing",
    destinationName: "Fixture",
  });
  const trip = await renderDetail(true);
  expect(await trip.findByText(text)).toBeTruthy();
});

it.each([
  ["no_route_near_origin", "No jeepney route near your starting point"],
  ["no_route_near_destination", "No jeepney route near this place"],
  ["no_forward_journey", "No jeepney trip between these places"],
  ["candidate_excluded_by_validation", "No journey suggestion yet"],
] as const)("explains an empty search: %s", async (reason, title) => {
  const result = { ...resultsFor(detailFor(0)), options: [], reason };
  result.coverage.alternatives_unchecked = false;
  jest
    .mocked(searchExperimentalItineraries)
    .mockResolvedValue({ success: true, message: "", data: result });
  const screen = await renderRoute();
  expect(await screen.findByText(title)).toBeTruthy();
});

it("opens a journey once when its card is tapped twice", async () => {
  jest.mocked(searchExperimentalItineraries).mockResolvedValue({
    success: true,
    message: "",
    data: resultsFor(detailFor(0)),
  });
  // Opening a journey moves the focus to it.
  jest.mocked(router.push).mockImplementation(() => {
    mockScreenFocused = false;
  });
  const screen = await renderRoute();
  const card = await screen.findByRole("button", { name: /Open J1/ });
  await fireEvent.press(card);
  await fireEvent.press(card);
  expect(router.push).toHaveBeenCalledTimes(1);
});

it("consumes Android Back for selection, then sheet expansion, before leaving", async () => {
  let handleBack: () => boolean | null | undefined = () => false;
  const subscription = jest
    .spyOn(BackHandler, "addEventListener")
    .mockImplementation((_, callback) => {
      handleBack = () => callback({} as never);
      return { remove: jest.fn() };
    });
  const detail = detailFor(0);
  useItinerarySelectionStore.getState().select({
    businessId: 12,
    search: resultsFor(detail),
    token: "back",
    destinationName: "Fixture",
    detail,
  });
  const screen = await renderDetail(true);
  await fireEvent.press(
    screen.getByRole("button", { name: /Show journey steps/ }),
  );
  await fireEvent.press(screen.getByRole("button", { name: /^Ride J1\./ }));
  await act(() => {
    expect(handleBack()).toBe(true);
  });
  expect(screen.getByTestId("itinerary-ride-0").props.strokeWidth).toBe(8);
  await act(() => {
    expect(handleBack()).toBe(true);
  });
  expect(
    screen.getByRole("button", { name: /Show journey steps/ }),
  ).toBeTruthy();
  expect(handleBack()).toBe(false);
  subscription.mockRestore();
});

it("disables automatic headers only for screens with their own guide navigation", async () => {
  const screen = await render(<BusinessLayout />);
  for (const name of [
    "experimental-itineraries",
    "journey-map",
    "journey-details",
  ])
    expect(screen.getByTestId(name).props.options.headerShown).toBe(false);
  expect(screen.getByTestId("jeepney-guide").props.options.title).toBe(
    "Jeepney Guide",
  );
});
describe("walking paths", () => {
  const longWalk = {
    ...walk,
    straight_line_distance_meters: 225,
    estimated_minutes: 3.9,
  };
  const egressStart = { latitude: 10.315, longitude: 123.94 };
  function openJourney(change: (detail: ItineraryDetail) => void = () => {}) {
    const detail = detailFor(1);
    detail.access_walk = { ...longWalk, path_token: "access-token" };
    detail.egress_walk = {
      ...longWalk,
      from: egressStart,
      path_token: "egress-token",
    };
    detail.transfers[0].walk = {
      ...walk,
      from: { latitude: 10.312, longitude: 123.91 },
    };
    change(detail);
    useItinerarySelectionStore.getState().select({
      businessId: 12,
      search: resultsFor(detail),
      token: "walks",
      destinationName: "Fixture",
      detail,
    });
    return renderDetail(true);
  }
  const path = {
    status: "available" as const,
    distance_meters: 332,
    duration_seconds: 354,
    // Google's documented example, which decodes to three points.
    encoded_polyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
    warnings: ["Use caution"],
  };
  const lastStep = "Get off near Sample hall";

  it("offers directions only for walks long enough to need them", async () => {
    jest.mocked(openGoogleMapsWalkingDirections).mockResolvedValue("opened");
    // The transfer walk is 10 m, so only the first and last walks have a link.
    const screen = await openJourney();
    const links = screen.getAllByRole("link", {
      name: "Walking directions in Google Maps",
    });
    expect(links).toHaveLength(2);
    await fireEvent.press(links[0]);
    expect(openGoogleMapsWalkingDirections).toHaveBeenCalledWith(
      walk.from,
      walk.to,
    );
    expect(screen.getAllByText("Local source")).toHaveLength(1);
  });

  it("loads each long walk once when the trip opens and draws it", async () => {
    jest
      .mocked(getItineraryWalkingPath)
      .mockResolvedValue({ success: true, message: "", data: path });
    const screen = await openJourney();
    const line = () =>
      screen.getByTestId("geometric-gap-2").props.coordinates as unknown[];
    await waitFor(() =>
      expect(screen.getAllByText(/332 m \(6 min\)/)).toHaveLength(2),
    );
    expect(
      jest.mocked(getItineraryWalkingPath).mock.calls.map(([, token]) => token),
    ).toEqual(["access-token", "egress-token"]);
    expect(screen.queryByTestId("selected-step")).toBeNull();
    // Each path adds 39.5 m and 2 minutes to the estimates it replaces.
    expect(screen.getByText("About 42 min")).toBeTruthy();
    expect(screen.getByText(/~196 m walk/)).toBeTruthy();
    await fireEvent.press(screen.getAllByText(lastStep)[1]);
    expect(line()).toHaveLength(5);
    expect(line()[0]).toEqual(egressStart);
    expect(line()[4]).toEqual(walk.to);
    expect(screen.getByText("Use caution")).toBeTruthy();
    expect(screen.getAllByTestId("selected-step")).toHaveLength(1);
    // Selecting other steps does not request a path again.
    await fireEvent.press(screen.getByRole("button", { name: /^Ride J1\./ }));
    expect(line()).toHaveLength(5);
    await fireEvent.press(screen.getAllByText(lastStep)[1]);
    expect(getItineraryWalkingPath).toHaveBeenCalledTimes(2);
  });

  it("uses the paths that arrive with the trip without requesting them", async () => {
    const screen = await openJourney((detail) => {
      detail.access_walk.path = path;
      detail.egress_walk.path = {
        ...path,
        status: "no_route",
        encoded_polyline: null,
      };
    });
    expect(screen.getAllByText(/332 m \(6 min\)/)).toHaveLength(1);
    expect(
      screen.getByTestId("geometric-gap-0").props.coordinates,
    ).toHaveLength(5);
    await fireEvent.press(screen.getAllByText(lastStep)[1]);
    expect(screen.getByText(/Exact path unavailable/)).toBeTruthy();
    expect(getItineraryWalkingPath).not.toHaveBeenCalled();
    expect(
      screen.getByText(/alking paths © OpenStreetMap contributors/),
    ).toBeTruthy();
  });

  it("shows the server's street distances instead of estimates", async () => {
    const screen = await openJourney((detail) => {
      detail.access_walk = {
        ...detail.access_walk,
        straight_line_distance_meters: 40,
        walking_distance_meters: 332,
        estimated_minutes: 5.9,
        path,
      };
      detail.egress_walk = { ...walk, from: egressStart };
      detail.totals = { ...detail.totals, walking_distance_meters: 345 };
    });
    // The totals already include the path, so it must not be added twice.
    expect(screen.getByText("About 38 min")).toBeTruthy();
    expect(screen.getByText(/~345 m walk/)).toBeTruthy();
    // The walk is long in reality, although the spot is 40 m away.
    expect(
      screen.getAllByRole("link", {
        name: "Walking directions in Google Maps",
      }),
    ).toHaveLength(1);
  });

  it("hides the straight line and shows the estimate while a path loads", async () => {
    jest
      .mocked(getItineraryWalkingPath)
      .mockReturnValue(new Promise(() => undefined));
    const screen = await openJourney();
    const color = (index: number) =>
      screen.getByTestId(`geometric-gap-${index}`).props.strokeColor;
    expect([color(0), color(1), color(2)]).toEqual([
      "transparent",
      "#6B7280",
      "transparent",
    ]);
    // Streets are longer than the straight line: 225 m x 1.3.
    expect(screen.getAllByText(/about 293 m/i)).toHaveLength(2);
    expect(screen.getByText(/~117 m walk/)).toBeTruthy();
  });

  it("keeps every map layer mounted in the same order for every selection", async () => {
    const screen = await openJourney();
    const layers = () =>
      screen
        .getByTestId("experimental-itinerary-map")
        .children.map((child) =>
          typeof child === "string"
            ? child
            : `${child.props.testID}:${child.props.zIndex}`,
        );
    const before = layers();
    expect(before.length).toBeGreaterThan(15);
    const steps = [/^Ride J1\./, /^Ride J2\./];
    for (const name of steps) {
      await fireEvent.press(screen.getByRole("button", { name }));
      expect(layers()).toEqual(before);
    }
    await fireEvent.press(screen.getAllByText(lastStep)[1]);
    expect(layers()).toEqual(before);
    expect(screen.getByTestId("itinerary-ride-1").props.strokeColor).toBe(
      "#2693FF",
    );
    await fireEvent.press(
      screen.getByRole("button", { name: /Hide journey steps/ }),
    );
    expect(layers()).toEqual(before);
    expect(screen.getByTestId("itinerary-ride-1").props.strokeWidth).toBe(8);
  });

  it.each([
    [
      "no suitable path",
      { ...path, status: "no_route", encoded_polyline: null },
    ],
    ["a failed request", null],
  ])("keeps the straight line after %s", async (_, data) => {
    jest
      .mocked(getItineraryWalkingPath)
      .mockResolvedValue(
        (data
          ? { success: true, message: "", data }
          : { success: false, message: "Unavailable", code: "ERROR" }) as never,
      );
    const screen = await openJourney();
    await fireEvent.press(screen.getAllByText(lastStep)[1]);
    expect(await screen.findByText(/Exact path unavailable/)).toBeTruthy();
    expect(screen.getByTestId("geometric-gap-2").props).toMatchObject({
      coordinates: [egressStart, walk.to],
      strokeColor: "#6B7280",
    });
    expect(screen.getAllByText(/about 293 m/i)).toHaveLength(2);
  });

  it("requests a path again only when its walk is selected after a temporary failure", async () => {
    jest.mocked(getItineraryWalkingPath).mockResolvedValue({
      success: true,
      message: "",
      data: { ...path, status: "timeout", encoded_polyline: null },
    });
    const screen = await openJourney((detail) => {
      detail.access_walk = walk;
    });
    await waitFor(() =>
      expect(getItineraryWalkingPath).toHaveBeenCalledTimes(1),
    );
    await fireEvent.press(screen.getByRole("button", { name: /^Ride J1\./ }));
    expect(getItineraryWalkingPath).toHaveBeenCalledTimes(1);
    jest
      .mocked(getItineraryWalkingPath)
      .mockResolvedValue({ success: true, message: "", data: path });
    await fireEvent.press(screen.getAllByText(lastStep)[1]);
    expect(await screen.findByText(/Walk 332 m \(6 min\)/)).toBeTruthy();
    expect(getItineraryWalkingPath).toHaveBeenCalledTimes(2);
  });

  it("shows a failed handoff in the step whose link was pressed", async () => {
    jest.mocked(openGoogleMapsWalkingDirections).mockResolvedValue("failed");
    const screen = await openJourney();
    const failed = /Could not open Google Maps/;
    const order = () =>
      screen
        .getAllByText(
          /^Directions in Google Maps$|Could not open Google Maps|^Ride$/,
        )
        .map((node) => String(node.props.children).split(" ")[0]);
    const links = () =>
      screen.getAllByRole("link", {
        name: "Walking directions in Google Maps",
      });
    await fireEvent.press(links()[0]);
    expect(await screen.findByText(failed)).toBeTruthy();
    expect(order().slice(0, 3)).toEqual(["Directions", "Could", "Ride"]);
    await fireEvent.press(links()[1]);
    await waitFor(() => expect(order().pop()).toBe("Could"));
    expect(screen.getAllByText(failed)).toHaveLength(1);
    jest.mocked(openGoogleMapsWalkingDirections).mockResolvedValue("opened");
    await fireEvent.press(links()[1]);
    await waitFor(() => expect(screen.queryByText(failed)).toBeNull());
  });

  it("scrolls to a ride that was pressed on the map", async () => {
    const screen = await openJourney();
    await fireEvent(
      screen.getByRole("button", { name: /^Ride J2\./ }),
      "onLayout",
      { nativeEvent: { layout: { y: 240, height: 120 } } },
    );
    mockScrollTo.mockClear();
    await fireEvent.press(screen.getByTestId("itinerary-ride-1"));
    // The sheet has to open first.
    expect(mockScrollTo).not.toHaveBeenCalled();
    await fireEvent(screen.getByTestId("persistent-sheet"), "onChange", 1);
    expect(mockScrollTo).toHaveBeenLastCalledWith({ y: 240, animated: true });
  });

  it.each([
    ["a short walk", { straight_line_distance_meters: 11 }],
    ["an older server", { path_token: undefined }],
    ["a prohibited stop", { status: "prohibited_access" as const }],
  ])("does not request a path for %s", async (_, change) => {
    const screen = await openJourney((detail) => {
      detail.access_walk = walk;
      detail.egress_walk = { ...detail.egress_walk, ...change };
    });
    await fireEvent.press(screen.getAllByText(lastStep)[1]);
    expect(getItineraryWalkingPath).not.toHaveBeenCalled();
    expect(screen.queryByText(/walking path|Exact path/i)).toBeNull();
  });
});
it("shows uncovered routes even when no work-limit flag was set", async () => {
  const detail = detailFor(0);
  const result = resultsFor(detail);
  result.max_transfers = 2;
  result.coverage.alternatives_unchecked = false;
  result.coverage.incomplete_reason = null;
  result.coverage.variants_outside_graph = [9];
  useItinerarySelectionStore.getState().select({
    businessId: 12,
    search: result,
    token: "coverage",
    destinationName: "Fixture",
    detail,
  });
  const screen = await renderDetail();
  expect(
    screen.getByText(/Other jeepney routes may also be available/),
  ).toBeTruthy();
});

it("shows one guide header and binds each card to its own distance in backend order", async () => {
  const result = resultsFor(detailFor(0));
  result.options[0] = {
    ...result.options[0],
    straight_line_walking_distance_meters: 90,
  };
  result.options.push({
    ...result.options[0],
    selection: "second",
    rank: 2,
    route_sequence: ["OTHER"],
    straight_line_walking_distance_meters: 240,
  });
  jest
    .mocked(searchExperimentalItineraries)
    .mockResolvedValue({ success: true, message: "", data: result });
  const screen = await renderRoute();
  await screen.findByText("2 found");
  expect(screen.getAllByText("Jeepney Guide")).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: "Go back" })).toHaveLength(1);
  expect(screen.queryByText("Jeepney itinerary preview")).toBeNull();
  expect(screen.getByText(/~117 m walk/)).toBeTruthy();
  expect(screen.getByText(/~312 m walk/)).toBeTruthy();
  expect(
    screen
      .getAllByRole("button", { name: /Open .* itinerary/ })
      .map((node) => node.props.accessibilityLabel),
  ).toEqual(["Open J1 itinerary", "Open OTHER itinerary"]);
});

it.each(["shared", "distinct", "conflicting landmark", "reported gap"])(
  "groups transfer presentation conservatively: %s",
  (kind) => {
    const detail = detailFor(1);
    const from = detail.ride_legs[0].alighting;
    const to = { ...detail.ride_legs[1].boarding };
    if (kind === "distinct")
      to.access_coordinate = {
        latitude: origin.latitude + 0.00001,
        longitude: origin.longitude,
      };
    if (kind === "conflicting landmark")
      to.landmark = { ...access.landmark!, place_id: "different" };
    expect(sharesTransferArea(from, to, kind === "reported gap" ? 10 : 0)).toBe(
      kind === "shared",
    );
  },
);

it("shows the skeleton from the first frame while the phone finds the location", async () => {
  mockLocationStatus = "loading";
  jest
    .mocked(searchExperimentalItineraries)
    .mockReturnValue(new Promise(() => {}));
  const screen = await renderRoute();
  expect(screen.getByTestId("journey-cards-loading")).toBeTruthy();
  expect(screen.getByText("Finding your location…")).toBeTruthy();
  expect(searchExperimentalItineraries).not.toHaveBeenCalled();
});

it.each(["denied", "unavailable"])(
  "offers a way forward when the location is %s",
  async (status) => {
    mockLocationStatus = status;
    const screen = await renderRoute();
    expect(screen.queryByTestId("journey-cards-loading")).toBeNull();
    expect(screen.getByText("Location needed")).toBeTruthy();
    mockRefreshLocation.mockClear();
    await fireEvent.press(screen.getByText("Try Again"));
    expect(mockRefreshLocation).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Choose starting point")).toBeTruthy();
  },
);

it("shows journey skeletons while search and signed map details are pending", async () => {
  jest
    .mocked(searchExperimentalItineraries)
    .mockReturnValue(new Promise(() => {}));
  const options = await renderRoute();
  expect(await options.findByTestId("journey-cards-loading")).toBeTruthy();
  expect(options.queryByText("Finding journeys…")).toBeNull();
  await options.unmount();
  const detail = detailFor(1);
  useItinerarySelectionStore.getState().select({
    businessId: 12,
    search: resultsFor(detail),
    token: "pending-details",
    destinationName: "Fixture",
  });
  jest.mocked(getExperimentalItinerary).mockReturnValue(new Promise(() => {}));
  const map = await renderDetail(true);
  expect(await map.findByTestId("journey-map-loading")).toBeTruthy();
  expect(map.queryByTestId("experimental-itinerary-map")).toBeNull();
  expect(map.queryByText("Loading journey…")).toBeNull();
  map.unmount();
});
it("keeps the new Going To header business-only", async () => {
  const screen = await render(
    <JeepneyRouteContextCard
      businessName="Fixture business"
      businessCoverPhotoUrl="https://example.com/business.jpg"
      onBack={jest.fn()}
    />,
  );
  expect(await screen.findByText("Going to")).toBeTruthy();
  expect(screen.getByText("Fixture business")).toBeTruthy();
  expect(screen.queryByText("Selected journey")).toBeNull();
  expect(screen.queryByText(/ride/)).toBeNull();
  expect(screen.getAllByRole("button", { name: "Go back" })).toHaveLength(1);
});

it.each([false, true])(
  "shows the existing mascot empty state with coverage-aware copy (incomplete: %s)",
  async (incomplete) => {
    const result = resultsFor(detailFor(0));
    result.options = [];
    result.reason = incomplete ? "search_incomplete" : null;
    result.coverage.alternatives_unchecked = incomplete;
    result.coverage.incomplete_reason = incomplete ? "candidate_budget" : null;
    jest
      .mocked(searchExperimentalItineraries)
      .mockResolvedValue({ success: true, message: "", data: result });
    const screen = await renderRoute();
    expect(await screen.findByText("No journey suggestion yet")).toBeTruthy();
    expect(
      screen.getByText(/not.*added.*SugboGo|not be added yet/),
    ).toBeTruthy();
    if (incomplete)
      expect(screen.getByText(/routes checked so far/)).toBeTruthy();
    expect(screen.queryByTestId("itinerary-search-coverage")).toBeNull();
    await fireEvent.press(
      screen.getByRole("button", { name: "Retry route search" }),
    );
    await waitFor(() =>
      expect(searchExperimentalItineraries).toHaveBeenCalledTimes(2),
    );
  },
);

it("offers interchangeable routes on one card and in the journey steps", async () => {
  const detail = detailFor(1);
  detail.ride_legs[0].alternative_route_codes = ["04C", "04I"];
  detail.ride_legs[0].heading_landmark = "Town Market";
  const result = resultsFor(detail);
  result.options[0].alternative_routes = [["04C", "04I"], []];
  jest
    .mocked(searchExperimentalItineraries)
    .mockResolvedValue({ success: true, message: "", data: result });
  const options = await renderRoute();
  await options.findByRole("button", {
    name: "Open J1, 04C or 04I then J2 itinerary",
  });
  expect(options.getAllByText(/whichever comes first/)).toHaveLength(1);
  expect(options.getByText(/^Take J1, 04C or 04I,/)).toBeTruthy();
  await options.unmount();
  useItinerarySelectionStore.getState().select({
    businessId: 12,
    search: result,
    token: "choices",
    destinationName: "Fixture",
    detail,
  });
  const screen = await renderDetail();
  expect(await screen.findByText("Toward Town Market")).toBeTruthy();
  for (const code of ["J1", "04C", "04I"])
    expect(screen.getByText(code)).toBeTruthy();
  // This screen has no map, so a ride must not look like a button to screen readers.
  expect(screen.queryByRole("button", { name: /^Ride J1/ })).toBeNull();
  expect(screen.getByText("1.0 km · Take whichever comes first")).toBeTruthy();
});

it.each([true, false])(
  "places a walking suggestion beside jeepney options (recommended: %s)",
  async (recommended) => {
    const result = resultsFor(detailFor(0));
    result.walking = {
      straight_line_distance_meters: 320,
      estimated_minutes: 6,
      recommended,
    };
    jest.mocked(openGoogleMapsWalkingDirections).mockResolvedValue("failed");
    jest
      .mocked(searchExperimentalItineraries)
      .mockResolvedValue({ success: true, message: "", data: result });
    const screen = await renderRoute();
    await screen.findByText("2 found");
    const labels = screen
      .getAllByRole("button", { name: /Walk there|itinerary/ })
      .map((node) => node.props.accessibilityLabel.split(",")[0]);
    expect(labels).toEqual(
      recommended
        ? ["Walk there", "Open J1 itinerary"]
        : ["Open J1 itinerary", "Walk there"],
    );
    await fireEvent.press(screen.getByTestId("walking-suggestion"));
    expect(openGoogleMapsWalkingDirections).toHaveBeenCalledWith(
      origin,
      destination,
    );
    expect(await screen.findByText(/Could not open Google Maps/)).toBeTruthy();
  },
);

describe("walking the whole trip", () => {
  const walking = {
    straight_line_distance_meters: 430,
    walking_distance_meters: 765,
    estimated_minutes: 11,
    recommended: true,
    path: {
      status: "available" as const,
      distance_meters: 765,
      duration_seconds: 612,
      // Google's documented example, which decodes to three points.
      encoded_polyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
      warnings: [],
      uses_footpaths: true,
    },
  };
  const openWalk = async (path = walking.path) => {
    const result = {
      ...resultsFor(detailFor(0)),
      walking: { ...walking, path },
    };
    jest
      .mocked(searchExperimentalItineraries)
      .mockResolvedValue({ success: true, message: "", data: result });
    const options = await renderRoute();
    const card = await options.findByTestId("walking-suggestion");
    // Like a jeepney card, the whole card opens the map.
    expect(options.queryByText(/Google Maps/)).toBeNull();
    await fireEvent.press(card);
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: "/(explorer)/business/[businessId]/walking-map",
      params: { businessId: 12 },
    });
    await options.unmount();
    return render(<WalkingMapRoute />);
  };

  it("draws the measured path in the app before offering Google Maps", async () => {
    jest.mocked(openGoogleMapsWalkingDirections).mockClear();
    jest.mocked(openGoogleMapsWalkingDirections).mockResolvedValue("failed");
    const screen = await openWalk();
    expect(openGoogleMapsWalkingDirections).not.toHaveBeenCalled();
    const line = screen.getByTestId("walking-path").props.coordinates;
    expect(line).toHaveLength(5);
    expect([line[0], line[4]]).toEqual([origin, destination]);
    expect(screen.getByText("About 11 min")).toBeTruthy();
    expect(screen.getByText("~765 m walk")).toBeTruthy();
    expect(screen.getByText(/Uses small footpaths/)).toBeTruthy();
    expect(screen.getByText(/OpenStreetMap contributors/)).toBeTruthy();
    const map = screen.getByTestId("walking-map");
    mockFit.mockClear();
    await fireEvent(map, "onLayout");
    await fireEvent(map, "onMapReady");
    await waitFor(() => expect(mockFit).toHaveBeenCalled());
    expect(mockFit.mock.lastCall![0]).toEqual(line);
    await fireEvent.press(
      screen.getByRole("link", { name: "Walking directions in Google Maps" }),
    );
    expect(openGoogleMapsWalkingDirections).toHaveBeenCalledWith(
      origin,
      destination,
    );
    expect(await screen.findByText(/Could not open Google Maps/)).toBeTruthy();
  });

  it("leaves out the note when the path follows streets", async () => {
    const screen = await openWalk({ ...walking.path, uses_footpaths: false });
    expect(screen.getByTestId("walking-path")).toBeTruthy();
    expect(screen.queryByText(/Uses small footpaths/)).toBeNull();
  });

  it("asks for a new search when no walk is stored", async () => {
    useItinerarySelectionStore.getState().restart();
    const screen = await render(<WalkingMapRoute />);
    expect(screen.getByText("These journeys are out of date")).toBeTruthy();
  });

  it.each([
    [199, 0],
    [200, 1],
  ])(
    "links a %i m walk of a trip to Google Maps %i times",
    async (meters, count) => {
      const detail = detailFor(0);
      detail.access_walk = {
        ...walk,
        path: { ...walking.path, distance_meters: meters },
      };
      useItinerarySelectionStore.getState().select({
        businessId: 12,
        search: resultsFor(detail),
        token: `walk-${meters}`,
        destinationName: "Fixture",
        detail,
      });
      const screen = await renderDetail(true);
      expect(screen.queryAllByText("Directions in Google Maps")).toHaveLength(
        count,
      );
      expect(screen.queryAllByText(/Uses small footpaths/)).toHaveLength(count);
    },
  );

  it("warns beside the Google Maps link of a jeepney trip's walk", async () => {
    const detail = detailFor(0);
    detail.access_walk = { ...walk, path: walking.path };
    useItinerarySelectionStore.getState().select({
      businessId: 12,
      search: resultsFor(detail),
      token: "footpaths",
      destinationName: "Fixture",
      detail,
    });
    const screen = await renderDetail(true);
    expect(screen.getAllByText(/Uses small footpaths/)).toHaveLength(1);
  });
});

it("shows only the walk when every ride would need as much walking", async () => {
  const result = resultsFor(detailFor(0));
  result.options = [];
  result.reason = "walking_is_shorter";
  result.walking = {
    straight_line_distance_meters: 104,
    estimated_minutes: 2,
    recommended: true,
  };
  jest
    .mocked(searchExperimentalItineraries)
    .mockResolvedValue({ success: true, message: "", data: result });
  const screen = await renderRoute();
  expect(await screen.findByTestId("walking-suggestion")).toBeTruthy();
  expect(screen.getByText("1 found")).toBeTruthy();
  expect(screen.queryByText("No journey suggestion yet")).toBeNull();
  expect(screen.queryByTestId("itinerary-search-coverage")).toBeNull();
});

it("names spots by corner and landmark and shows the merchant's directions", async () => {
  const detail = detailFor(1);
  const named = (corner: string | null, landmark: string | null) => ({
    ...access,
    landmark: null,
    spot_name: corner || landmark ? { corner, landmark } : null,
  });
  detail.ride_legs[0].boarding = named(
    "Colon St. corner Osmeña Blvd.",
    "Metro",
  );
  detail.ride_legs[0].alighting = named(null, null);
  detail.ride_legs[1].boarding = named(null, "Carbon Market");
  detail.ride_legs[1].alighting = named("Mabini St. corner Colon St.", null);
  detail.transfers[0].walk = { ...walk, straight_line_distance_meters: 40 };
  detail.arrival_landmark = {
    id: 1,
    name: "Blue gate",
    ...destination,
    access_directions: "Enter beside the bakery.",
  };
  useItinerarySelectionStore.getState().select({
    businessId: 12,
    search: resultsFor(detail),
    token: "named",
    destinationName: "Fixture",
    detail,
  });
  const screen = await renderDetail();
  expect(
    await screen.findByText("Walk to the corner of Colon St. and Osmeña Blvd."),
  ).toBeTruthy();
  expect(screen.getByText("Near Metro · about 13 m")).toBeTruthy();
  expect(screen.getByText("Get off at the suggested spot")).toBeTruthy();
  expect(
    screen.getByText(
      "Approximate spot · Walk about 52 m to a spot near Carbon Market for J2",
    ),
  ).toBeTruthy();
  expect(
    screen.getByText("Get off at the corner of Mabini St. and Colon St."),
  ).toBeTruthy();
  expect(screen.getByText("Enter beside the bakery.")).toBeTruthy();
  expect(screen.getByText(/OpenStreetMap contributors/)).toBeTruthy();
  expect(screen.queryByText("Google Maps")).toBeNull();
});

it.each([
  ["same corner with a small gap", "Colon St. corner Mabini St.", 12, true],
  ["same corner too far apart", "Colon St. corner Mabini St.", 60, false],
  ["another corner", "Colon St. corner Osmeña Blvd.", 12, false],
])("describes a transfer at the %s", async (_, corner, gap, sameSpot) => {
  const detail = detailFor(1);
  const spot = (name: string) => ({
    ...access,
    landmark: null,
    spot_name: { corner: name, landmark: null },
  });
  detail.ride_legs[0].alighting = spot("Colon St. corner Mabini St.");
  detail.ride_legs[1].boarding = spot(corner);
  detail.ride_legs[1].alternative_route_codes = ["04C"];
  detail.transfers[0].walk = { ...walk, straight_line_distance_meters: gap };
  useItinerarySelectionStore.getState().select({
    businessId: 12,
    search: resultsFor(detail),
    token: "transfer",
    destinationName: "Fixture",
    detail,
  });
  const screen = await renderDetail();
  expect(
    await screen.findByText(
      `${sameSpot ? "Transfer" : "Get off"} at the corner of Colon St. and Mabini St.`,
    ),
  ).toBeTruthy();
  // The next ride's row already names the routes to catch at a shared spot.
  expect(
    screen.queryAllByText(
      `Walk about ${Math.round(gap * 1.3)} m to the corner of ${corner.replace(" corner ", " and ")} for J2 or 04C`,
    ),
  ).toHaveLength(sameSpot ? 0 : 1);
  expect(screen.queryByText(/nearby/)).toBeNull();
});

it("shows distances when the server sends no trip time", async () => {
  const detail = detailFor(0);
  detail.totals = { ...totals, estimated_minutes: undefined };
  const result = resultsFor(detail);
  result.options[0].estimated_minutes = undefined;
  jest
    .mocked(searchExperimentalItineraries)
    .mockResolvedValue({ success: true, message: "", data: result });
  const options = await renderRoute();
  expect(await options.findByText("3.0 km ride")).toBeTruthy();
  expect(options.queryByText(/min$/)).toBeNull();
  await options.unmount();
  useItinerarySelectionStore.getState().select({
    businessId: 12,
    search: result,
    token: "no-time",
    destinationName: "Fixture",
    detail,
  });
  const screen = await renderDetail(true);
  expect(screen.getByText("3.0 km ride")).toBeTruthy();
});

describe("route details on the map", () => {
  const middle = { latitude: 10.31, longitude: 123.95 };
  const spot = (
    point: typeof origin,
    spot_name: ItineraryAccess["spot_name"] = null,
  ): ItineraryAccess => ({
    ...access,
    route_position: { ...point, fraction: 0.5 },
    access_coordinate: point,
    landmark: null,
    spot_name,
  });
  /** Open a trip that goes east on J1, then north on J2. */
  async function openMap(change: (detail: ItineraryDetail) => void = () => {}) {
    const detail = detailFor(1);
    const [first, second] = detail.ride_legs;
    first.geometry = [origin, middle];
    first.boarding = spot(origin);
    first.alighting = spot(middle);
    second.geometry = [middle, destination];
    second.boarding = spot(middle);
    second.alighting = spot(destination);
    change(detail);
    useItinerarySelectionStore.getState().select({
      businessId: 12,
      search: resultsFor(detail),
      token: "map",
      destinationName: "Fixture",
      detail,
    });
    const screen = await renderDetail(true);
    const map = screen.getByTestId("experimental-itinerary-map");
    // As tall as the test window, which also sets the height of the sheet.
    await fireEvent(map, "onLayout", {
      nativeEvent: { layout: { width: 390, height: 1334 } },
    });
    await fireEvent(map, "onMapReady");
    await fireEvent(map, "onRegionChangeComplete");
    return screen;
  }
  type Screen = Awaited<ReturnType<typeof openMap>>;
  const shown = (screen: Screen, testID: string) =>
    screen.queryAllByTestId(testID).filter(({ props }) => props.opacity === 1);
  const shownLandmarks = (screen: Screen) =>
    shown(screen, "journey-landmark-label");
  const shownPins = (screen: Screen) => shown(screen, "journey-landmark-icon");

  /** List the shown bubbles by what they tell the passenger to do. */
  const shownBubbles = (screen: Screen) =>
    screen
      .getAllByTestId("journey-stop-bubble", { includeHiddenElements: true })
      .filter(({ props }) => props.opacity === 1)
      .map((bubble) =>
        String(
          within(bubble).getByText(/^(Board|Transfer to|Get off)$/).props
            .children,
        ),
      );
  const openSteps = (screen: Screen) =>
    fireEvent.press(screen.getByRole("button", { name: /Show journey steps/ }));

  it("moves once more when the camera stops before the destination is clear", async () => {
    const screen = await openMap();
    await openSteps(screen);
    const map = screen.getByTestId("experimental-itinerary-map");
    const stop = (isGesture = false) =>
      fireEvent(map, "onRegionChangeComplete", {}, { isGesture });
    const select = async () => {
      mockFit.mockClear();
      await fireEvent.press(
        screen.getAllByText("Get off at the suggested spot").at(-1)!,
      );
      await waitFor(() => expect(mockFit).toHaveBeenCalledTimes(1));
    };
    // The zoom places the walk far above the card until the map moves again.
    mockZoom = 20;
    try {
      await select();
      await stop();
      await waitFor(() => expect(mockFit).toHaveBeenCalledTimes(2));
      expect(mockFit.mock.calls[1][0]).toEqual(mockFit.mock.calls[0][0]);
      expect(mockFit.mock.calls[1][1].animated).toBe(false);
      // It never repeats, even when the second move does not help.
      await stop();
      expect(mockFit).toHaveBeenCalledTimes(2);

      await fireEvent.press(screen.getByRole("button", { name: /^Ride J1\./ }));
      await waitFor(() => expect(mockFit).toHaveBeenCalledTimes(3));
      await stop(true);
      await stop();
      expect(mockFit).toHaveBeenCalledTimes(3);
    } finally {
      mockZoom = 1;
    }
  });

  it("names the routes that take other streets", async () => {
    const screen = await openMap((detail) => {
      detail.ride_legs[0].alternative_route_codes = ["J7", "J8"];
      detail.ride_legs[0].other_street_route_codes = ["J7", "J8"];
    });
    await openSteps(screen);
    expect(
      screen.getByText("J7 and J8 take other streets to the same stop"),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: /^Ride J1, J7 or J8\. J7 and J8 take other streets/,
      }),
    ).toBeTruthy();
  });

  it("offers to save the trip beside its summary", async () => {
    const screen = await openMap();
    expect(
      screen.getByRole("button", { name: "Save journey offline" }),
    ).toBeTruthy();
    expect(screen.getByText("Save")).toBeTruthy();
    await openSteps(screen);
    expect(screen.queryByText("Save")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Save journey offline" }),
    ).toBeTruthy();
  });

  it("highlights a ride by fading the others and labeling both ends", async () => {
    const screen = await openMap();
    const color = (index: number) =>
      screen.getByTestId(`itinerary-ride-${index}`).props.strokeColor;
    const full = [color(0), color(1)];
    await openSteps(screen);
    await fireEvent.press(screen.getByRole("button", { name: /^Ride J1\./ }));
    expect([color(0), color(1)]).toEqual([full[0], `${full[1]}59`]);
    await waitFor(() =>
      expect(shownBubbles(screen)).toEqual(["Board", "Transfer to"]),
    );
    await fireEvent.press(screen.getByRole("button", { name: /^Ride J2\./ }));
    expect([color(0), color(1)]).toEqual([`${full[0]}59`, full[1]]);
    await waitFor(() =>
      expect(shownBubbles(screen)).toEqual(["Transfer to", "Get off"]),
    );
  });

  it("waits for the map padding when a tapped step opens the sheet", async () => {
    // Android cancels a zoom that starts before the new padding is applied.
    const screen = await openMap();
    await waitFor(() => expect(mockFit).toHaveBeenCalled());
    const fitTimes: number[] = [];
    mockFit.mockImplementation(() => fitTimes.push(Date.now()));
    const pressed = Date.now();
    // The first step shows below the summary of the collapsed sheet.
    await fireEvent.press(screen.getByText(/^Walk to /));
    await waitFor(() => expect(fitTimes.length).toBe(1));
    expect(fitTimes[0] - pressed).toBeGreaterThanOrEqual(PADDING_SETTLE_MS - 5);
    expect(mockFit.mock.lastCall![0]).not.toContainEqual(middle);
  });

  it("names the landmark of the open stop only, and keeps it in view", async () => {
    const market = {
      corner: null,
      landmark: "Town Market",
      landmark_location: { latitude: 10.3205, longitude: 123.93 },
    };
    const screen = await openMap((detail) => {
      detail.ride_legs[0].boarding = spot(origin, {
        corner: null,
        landmark: "Sent by an older server",
      });
      detail.ride_legs[1].alighting = spot(destination, market);
    });
    expect(shownLandmarks(screen).length).toBe(0);
    await openSteps(screen);
    mockFit.mockClear();
    await fireEvent.press(
      screen.getAllByText("Get off near Town Market").at(-1)!,
    );
    await waitFor(() => expect(shownLandmarks(screen).length).toBe(1));
    expect(shownLandmarks(screen)[0].props).toMatchObject({
      coordinate: market.landmark_location,
      tappable: false,
    });
    await waitFor(() => expect(mockFit).toHaveBeenCalled());
    expect(mockFit.mock.lastCall![0]).toContainEqual(market.landmark_location);
    await fireEvent.press(screen.getByRole("button", { name: /^Ride J1\./ }));
    await waitFor(() => expect(shownLandmarks(screen).length).toBe(0));
  });

  it("keeps the landmark's pin when its name has no space, and names it on tap", async () => {
    const screen = await openMap((detail) => {
      detail.ride_legs[1].alighting = spot(destination, {
        corner: null,
        landmark: "Town Market",
        landmark_location: { latitude: 10.3205, longitude: 123.93 },
      });
    });
    expect(shownPins(screen)).toHaveLength(0);
    await openSteps(screen);
    // The map is zoomed out until the whole trip is a single spot.
    mockZoom = 0.001;
    await fireEvent.press(
      screen.getAllByText("Get off near Town Market").at(-1)!,
    );
    await fireEvent(
      screen.getByTestId("experimental-itinerary-map"),
      "onRegionChangeComplete",
    );
    expect(shownPins(screen)).toHaveLength(1);
    expect(shownLandmarks(screen)).toHaveLength(0);
    await fireEvent.press(shownPins(screen)[0]);
    expect(shownLandmarks(screen)).toHaveLength(1);
    await fireEvent.press(screen.getByRole("button", { name: /^Ride J1\./ }));
    expect(shownPins(screen)).toHaveLength(0);
    expect(shownLandmarks(screen)).toHaveLength(0);
    mockZoom = 1;
  });

  it("shows what a ride passes and when to get ready", async () => {
    const landmark = (name: string, longitude: number, meters: number) => ({
      name,
      location: { latitude: 10.3102, longitude },
      meters_before_stop: meters,
    });
    const screen = await openMap((detail) => {
      detail.ride_legs[0].passing_landmarks = [
        landmark("City Market", 123.91, 4300),
        landmark("Grand Mall", 123.925, 2700),
      ];
      detail.ride_legs[0].get_ready_landmark = landmark(
        "North Terminal",
        123.945,
        532,
      );
    });
    expect(shownPins(screen)).toHaveLength(0);
    await openSteps(screen);
    const steps = within(screen.getByTestId("journey-sheet"));
    // Only the place to get ready is named at once. The other places stay folded.
    const ready = steps.getByRole("button", {
      name: "Get ready after North Terminal",
    });
    expect(steps.queryByText("City Market")).toBeNull();
    await fireEvent.press(
      steps.getByRole("button", { name: "Passes 2 landmarks" }),
    );
    expect(steps.getByText("City Market")).toBeTruthy();
    expect(steps.getByText("Grand Mall")).toBeTruthy();
    expect(shownPins(screen)).toHaveLength(0);
    await fireEvent.press(
      steps.getByRole("button", { name: "Passes 2 landmarks" }),
    );
    expect(steps.queryByText("City Market")).toBeNull();
    expect(
      steps.getByText("Place names © OpenStreetMap contributors"),
    ).toBeTruthy();
    mockFit.mockClear();
    await fireEvent.press(
      screen.getByRole("button", {
        name: /^Ride J1\./,
      }),
    );
    expect(shownPins(screen)).toHaveLength(3);
    // Only the place to get ready stands out, and every stop is above all three.
    const [city, mall, terminal] = shownPins(screen).map(
      ({ props }) => props.zIndex,
    );
    expect(city).toBe(mall);
    expect(terminal).toBeGreaterThan(city);
    const stopLayers = screen
      .getByTestId("experimental-itinerary-map")
      .children.flatMap((child) =>
        typeof child !== "string" &&
        /^#[0-9A-F]{6}:(true|false)$/i.test(child.props.snapshotKey ?? "")
          ? [child.props.zIndex]
          : [],
      );
    expect(Math.min(...stopLayers, Infinity)).toBeGreaterThan(terminal);
    const namedPlaces = () =>
      shownLandmarks(screen).map(({ props }) => props.coordinate.longitude);
    // Only the place to get ready is named. The others say their name on tap.
    await waitFor(() => expect(namedPlaces()).toEqual([123.945]));
    await fireEvent.press(shownPins(screen)[0]);
    await waitFor(() => expect(namedPlaces()).toEqual([123.91, 123.945]));
    await fireEvent.press(shownPins(screen)[0]);
    await waitFor(() => expect(namedPlaces()).toEqual([123.945]));
    await waitFor(() => expect(mockFit).toHaveBeenCalled());
    expect(mockFit.mock.lastCall![0]).toContainEqual({
      latitude: 10.3102,
      longitude: 123.945,
    });
    await fireEvent.press(screen.getByRole("button", { name: /^Ride J2\./ }));
    expect(shownPins(screen)).toHaveLength(0);
    await waitFor(() => expect(shownLandmarks(screen)).toHaveLength(0));
    // The line shows its place on the map, like the rest of its ride.
    await fireEvent.press(ready);
    expect(shownPins(screen)).toHaveLength(3);
    expect(
      screen.getByRole("button", { name: /^Ride J1\./ }).props
        .accessibilityState.selected,
    ).toBe(true);
  });

  it("moves the map to the business from the arrival step", async () => {
    const screen = await openMap();
    await openSteps(screen);
    mockFit.mockClear();
    await fireEvent.press(screen.getByRole("button", { name: /^Arrive at / }));
    expect(
      within(screen.getByTestId("selected-step").parent!).getByText(
        /^Arrive at /,
      ),
    ).toBeTruthy();
    await waitFor(() => expect(mockFit).toHaveBeenCalled());
    const points = mockFit.mock.lastCall![0] as (typeof destination)[];
    for (const axis of ["latitude", "longitude"] as const) {
      const values = points.map((point) => point[axis]);
      expect(Math.min(...values)).toBeCloseTo(destination[axis] - 0.0008, 6);
      expect(Math.max(...values)).toBeCloseTo(destination[axis] + 0.0008, 6);
    }
  });

  it("shows no ride landmarks when the server sends none", async () => {
    const screen = await openMap((detail) => {
      detail.ride_legs[0].get_ready_landmark = null;
    });
    await openSteps(screen);
    expect(screen.queryByText(/^Passes/)).toBeNull();
    expect(screen.queryByText(/^Get ready/)).toBeNull();
    expect(screen.queryByText(/^Toward/)).toBeNull();
    expect(
      screen.getByRole("button", {
        name: "Ride J1. Show this ride on the map",
      }),
    ).toBeTruthy();
  });

  it("names a single landmark without asking for a tap", async () => {
    const screen = await openMap((detail) => {
      detail.ride_legs[0].passing_landmarks = [
        {
          name: "City Market",
          location: { latitude: 10.3102, longitude: 123.91 },
          meters_before_stop: 4300,
        },
      ];
    });
    expect(screen.getByText("Passes City Market")).toBeTruthy();
  });

  it("points arrows along each ride and hides those of a faded ride", async () => {
    const screen = await openMap();
    const shownArrows = (index: number) =>
      screen
        .getAllByTestId(`ride-arrow-${index}`)
        .filter(({ props }) => props.strokeColor === "#FFFFFF")
        .map(({ props }) => props.coordinates);
    await waitFor(() => expect(shownArrows(0).length).toBeGreaterThan(0));
    // The first ride goes east, so the tip is east of both sides.
    for (const [left, tip, right] of shownArrows(0)) {
      expect(tip.longitude).toBeGreaterThan(left.longitude);
      expect(tip.longitude).toBeGreaterThan(right.longitude);
    }
    for (const [left, tip] of shownArrows(1))
      expect(tip.latitude).toBeGreaterThan(left.latitude);
    const mounted = screen.getAllByTestId(/^ride-arrow-/).length;
    await openSteps(screen);
    await fireEvent.press(screen.getByRole("button", { name: /^Ride J2\./ }));
    expect(shownArrows(0)).toHaveLength(0);
    expect(screen.getAllByTestId(/^ride-arrow-/)).toHaveLength(mounted);
  });

  it("shows the avatar only for a start chosen away from the current location", async () => {
    const opacity = (screen: Screen, id: string) =>
      screen.getByTestId(id).props.opacity;
    const away = (detail: ItineraryDetail) => {
      // Far enough from the first stop to leave space for the avatar.
      detail.origin = { latitude: 10.306, longitude: 123.9 };
    };
    const current = await openMap(away);
    expect(opacity(current, "explorer-location-marker")).toBe(0);
    expect(opacity(current, "explorer-location-dot")).toBe(1);
    await current.unmount();
    useJourneyOriginStore.getState().confirmOrigin(12, {
      type: "selected",
      label: "Chosen place",
      latitude: 10.306,
      longitude: 123.9,
    });
    const chosen = await openMap(away);
    expect(opacity(chosen, "explorer-location-marker")).toBe(1);
    expect(opacity(chosen, "explorer-location-dot")).toBe(0);
  });

  it("hides Google's place names", async () => {
    const screen = await openMap();
    expect(
      screen.getByTestId("experimental-itinerary-map").props.customMapStyle,
    ).toContainEqual({
      featureType: "poi",
      elementType: "labels",
      stylers: [{ visibility: "off" }],
    });
  });
});
