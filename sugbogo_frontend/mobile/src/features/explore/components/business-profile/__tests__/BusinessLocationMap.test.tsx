import { act, fireEvent, render } from "@testing-library/react-native";

import BusinessLocationMap from "../BusinessLocationMap";

let mockZoom = 1;
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("@/shared/components/MapMarker", () => () => null);
jest.mock("react-native-maps", () => {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const React = require("react");
  const { View } = require("react-native");
  /* eslint-enable @typescript-eslint/no-require-imports */
  const Map = React.forwardRef(function Map(props: object, ref: unknown) {
    React.useImperativeHandle(ref, () => ({
      pointForCoordinate: async (point: {
        latitude: number;
        longitude: number;
      }) => ({
        x: 195 + (point.longitude - 123.9) * 40_000 * mockZoom,
        y: 300 - (point.latitude - 10.3) * 40_000 * mockZoom,
      }),
    }));
    return <View {...props} />;
  });
  return {
    __esModule: true,
    default: Map,
    Marker: View,
    PROVIDER_GOOGLE: "google",
  };
});

const location = {
  address: "Govnt",
  city: "Cebu City",
  province: "Cebu",
  latitude: 10.3,
  longitude: 123.9,
};
const landmark = (name: string, latitude: number, longitude = 123.9) => ({
  name,
  latitude,
  longitude,
  is_arrival_point: name === "Campus",
  access_directions: "",
});
const landmarks = [
  landmark("Bakery", 10.302),
  landmark("Campus", 10.298),
  landmark("Unknown", Number.NaN),
];

type Screen = Awaited<ReturnType<typeof render>>;
const shown = (screen: Screen, testID: string) =>
  screen.queryAllByTestId(testID).filter(({ props }) => props.opacity === 1);
const moveMap = (screen: Screen) =>
  act(async () => {
    screen.getByTestId("business-location-map").props.onRegionChangeComplete();
  });

describe("business location map", () => {
  beforeEach(() => {
    mockZoom = 1;
  });

  it("shows the landmarks with their names, and keeps the pins when zoomed out", async () => {
    const screen = await render(
      <BusinessLocationMap
        location={location}
        landmarks={landmarks}
        interactive
      />,
    );
    await fireEvent(screen.getByTestId("business-location-map"), "layout", {
      nativeEvent: { layout: { width: 390, height: 600 } },
    });
    // The landmark without a position is left out.
    expect(shown(screen, "journey-landmark-icon")).toHaveLength(2);
    await moveMap(screen);
    expect(shown(screen, "journey-landmark-label")).toHaveLength(2);

    mockZoom = 0.001;
    await moveMap(screen);
    expect(shown(screen, "journey-landmark-icon")).toHaveLength(2);
    const names = shown(screen, "journey-landmark-label").length;
    expect(names).toBeLessThan(2);
  });

  it("shows only the business when there are no landmarks", async () => {
    const screen = await render(<BusinessLocationMap location={location} />);
    await moveMap(screen);
    expect(screen.queryByTestId("journey-landmark-icon")).toBeNull();
    expect(
      screen.getByTestId("business-location-map").props.initialRegion,
    ).toMatchObject({ latitudeDelta: 0.006, longitudeDelta: 0.006 });
  });
});
