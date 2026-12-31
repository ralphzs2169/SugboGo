import { render } from "@testing-library/react-native";
import { Platform } from "react-native";

import { MAP_STYLE } from "@/features/merchant/constants/registration/map.constants";
import { ANDROID_LIGHT_MAP_STYLE } from "@/shared/constants/androidLightMapStyle";
import LocationPickerMap from "../LocationPickerMap";

jest.mock("expo-router", () => ({
  useIsFocused: () => true,
}));

jest.mock("react-native-maps", () => {
  const { View } =
    jest.requireActual<typeof import("react-native")>("react-native");

  return {
    __esModule: true,
    default: (props: React.ComponentProps<typeof View>) => (
      <View {...props} testID="location-picker-native-map" />
    ),
    Marker: View,
    PROVIDER_GOOGLE: "google",
  };
});

function region(latitude: number, longitude: number, latitudeDelta = 0.01) {
  return { latitude, longitude, latitudeDelta, longitudeDelta: latitudeDelta };
}

it.each([
  ["android", ANDROID_LIGHT_MAP_STYLE],
  ["ios", MAP_STYLE],
] as const)("styles the %s location picker", async (os, style) => {
  const platform = jest.replaceProperty(Platform, "OS", os);

  try {
    const screen = await render(
      <LocationPickerMap latitude={null} longitude={null} fullScreen />,
    );
    const map = screen.getByTestId("location-picker-native-map");

    expect(map.props.customMapStyle).toBe(style);
    expect(map.props).not.toHaveProperty("googleMapId");
  } finally {
    platform.restore();
  }
});

describe("fixed pin", () => {
  async function renderPicker(latitude: number | null) {
    const onLocationSelect = jest.fn();
    const onMovingChange = jest.fn();
    const screen = await render(
      <LocationPickerMap
        latitude={latitude}
        longitude={latitude === null ? null : 123.88}
        onLocationSelect={onLocationSelect}
        onMovingChange={onMovingChange}
        fullScreen
      />,
    );
    const map = screen.getByTestId("location-picker-native-map");
    return { screen, map, onLocationSelect, onMovingChange };
  }

  it("selects the map center after the user moves the map", async () => {
    const { screen, map, onLocationSelect, onMovingChange } =
      await renderPicker(null);

    expect(screen.getByTestId("location-picker-pin")).toBeTruthy();
    map.props.onRegionChangeStart(region(10.3, 123.88), { isGesture: true });
    expect(onMovingChange).toHaveBeenLastCalledWith(true);
    map.props.onRegionChangeComplete(region(10.32, 123.89), {
      isGesture: true,
    });
    expect(onMovingChange).toHaveBeenLastCalledWith(false);
    expect(onLocationSelect).toHaveBeenCalledWith(10.32, 123.89, true);

    map.props.onRegionChangeComplete(region(10.33, 123.9, 0.05), {
      isGesture: true,
    });
    expect(onLocationSelect).toHaveBeenLastCalledWith(10.33, 123.9, false);
  });

  it("ignores its own animations and keeps exact coordinates after a pinch", async () => {
    const { map, onLocationSelect } = await renderPicker(10.31);

    map.props.onRegionChangeComplete(region(10.32, 123.89), {
      isGesture: false,
    });
    expect(onLocationSelect).not.toHaveBeenCalled();

    map.props.onRegionChangeComplete(region(10.310001, 123.880001, 0.005), {
      isGesture: true,
    });
    expect(onLocationSelect).toHaveBeenCalledWith(10.31, 123.88, true);
  });

  it("keeps the map centered in its own view, flat, and still while zooming", async () => {
    const { map } = await renderPicker(10.31);

    expect(map.props.mapPadding.top).toBe(map.props.mapPadding.bottom);
    expect(map.props.pitchEnabled).toBe(false);
    expect(map.props.rotateEnabled).toBe(false);
    expect(map.props.scrollDuringRotateOrZoomEnabled).toBe(false);
  });
});
