import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react-native";
import React, { type PropsWithChildren } from "react";
import { Alert } from "react-native";

import { reverseGeocode } from "@/shared/api/googlePlaces.service";
import type { BusinessLocation } from "@/shared/types/BusinessLocation.types";
import { presentBottomSheet } from "@/shared/utils/presentBottomSheet.utils";
import BusinessLocationSearchSheet from "../../components/registration/location/BusinessLocationSearchSheet";
import ConfirmLocationSheet from "../../components/registration/location/ConfirmLocationSheet";
import CurrentLocationButton from "../../components/registration/location/CurrentLocationButton";
import LocationPickerHeader from "../../components/registration/location/LocationPickerHeader";
import LocationPickerMap from "../../components/registration/location/LocationPickerMap";
import { useLocationChangeDraftStore } from "../../stores/locationChangeDraftStore";
import type { MerchantBusinessProfileResponse } from "../../types/merchantBusinessProfile.types";
import { toPickerLocation } from "../../utils/locationChange.utils";
import LocationPickerScreen from "../LocationPickerScreen";

const mockRefreshLocation = jest.fn();
const mockUserLocation = jest.fn((_options: unknown) => ({
  refreshLocation: mockRefreshLocation,
}));

jest.mock("@/shared/hooks/useUserLocation", () => ({
  __esModule: true,
  default: (options: unknown) => mockUserLocation(options),
}));
jest.mock("react-native-toast-message", () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));
jest.mock("@/shared/api/googlePlaces.service", () => ({
  reverseGeocode: jest.fn(),
}));
jest.mock("../../components/registration/location/LocationPickerMap", () => ({
  __esModule: true,
  default: jest.fn(() => null),
}));
jest.mock(
  "../../components/registration/location/ConfirmLocationSheet",
  () => ({ __esModule: true, default: jest.fn(() => null) }),
);
jest.mock(
  "../../components/registration/location/CurrentLocationButton",
  () => ({ __esModule: true, default: jest.fn(() => null) }),
);
jest.mock(
  "../../components/registration/location/LocationPickerHeader",
  () => ({ __esModule: true, default: jest.fn(() => null) }),
);
jest.mock(
  "../../components/registration/location/BusinessLocationSearchSheet",
  () => ({ __esModule: true, default: jest.fn(() => null) }),
);
jest.mock("@/shared/utils/presentBottomSheet.utils", () => ({
  presentBottomSheet: jest.fn(),
}));

const map = () => (LocationPickerMap as jest.Mock).mock.lastCall[0];
const sheet = () => (ConfirmLocationSheet as jest.Mock).mock.lastCall[0];
const currentLocation = () =>
  (CurrentLocationButton as jest.Mock).mock.lastCall[0];

const place: BusinessLocation = {
  latitude: 10.32,
  longitude: 123.89,
  formattedAddress: "Selected place",
  province: "Cebu",
  city: "Cebu City",
  barangay: "Lahug",
  streetAddress: "Place street",
  isWithinServiceArea: true,
};

function found(formattedAddress: string, isWithinServiceArea = true) {
  return {
    success: true,
    message: "Location resolved successfully.",
    data: {
      address: {
        formattedAddress,
        province: "Cebu",
        city: "Cebu City",
        barangay: "Lahug",
        streetAddress: "Street",
      },
      is_within_service_area: isWithinServiceArea,
    },
  };
}

const failed = {
  success: false,
  code: "NETWORK_ERROR",
  message: "Unable to connect to the location service.",
};

/** Creates a lookup that is answered later by the test. */
function pendingLookup() {
  let answer: (value: unknown) => void = () => undefined;
  (reverseGeocode as jest.Mock).mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  return (value: unknown) =>
    act(async () => {
      answer(value);
      await Promise.resolve();
    });
}

let client: QueryClient;

async function renderPicker(
  initialLocation: BusinessLocation | null = null,
  isConfirming = false,
) {
  const onConfirm = jest.fn();
  const element = (confirming: boolean) => (
    <LocationPickerScreen
      initialLocation={initialLocation}
      onConfirm={onConfirm}
      onClose={jest.fn()}
      isConfirming={confirming}
    />
  );
  const screen = await render(element(isConfirming), {
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return { screen, onConfirm, element };
}

/** Moves the map under the pin, then waits for the automatic check. */
async function moveMap(latitude: number, longitude = 123.88, zoomedIn = true) {
  await act(async () => {
    map().onLocationSelect(latitude, longitude, zoomedIn);
  });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(800);
  });
}

describe("LocationPickerScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (reverseGeocode as jest.Mock).mockReset();
    mockRefreshLocation.mockReset();
    jest.useFakeTimers();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
  });

  afterEach(() => {
    client.clear();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("opens search from the header and stops map interaction only while confirming", async () => {
    const { screen, element } = await renderPicker();
    const header = LocationPickerHeader as jest.Mock;

    await act(async () => header.mock.lastCall[0].onSearch());
    expect(presentBottomSheet).toHaveBeenCalledTimes(1);
    expect(map().interactionEnabled).toBe(true);
    expect(sheet().status).toBe("none");

    await screen.rerender(element(true));
    expect(map().interactionEnabled).toBe(false);
    expect(map().onLocationSelect).toBeUndefined();
    expect(currentLocation().disabled).toBe(true);
  });

  it("looks up only the spot where the map comes to rest", async () => {
    (reverseGeocode as jest.Mock).mockResolvedValue(found("Resting address"));
    const { onConfirm } = await renderPicker();

    await act(async () => {
      map().onLocationSelect(10.31, 123.88, true);
      await jest.advanceTimersByTimeAsync(400);
    });
    expect(sheet().status).toBe("unchecked");
    await moveMap(10.33);

    expect(reverseGeocode).toHaveBeenCalledTimes(1);
    expect(reverseGeocode).toHaveBeenCalledWith(10.33, 123.88);
    expect(sheet()).toMatchObject({
      status: "ready",
      address: "Resting address",
    });
    // The map is already there, so it must not move or zoom by itself.
    expect(map().followSelection).toBe(false);

    await act(async () => sheet().onConfirm());
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        latitude: 10.33,
        longitude: 123.88,
        streetAddress: "Street",
      }),
      false,
    );
  });

  it("does not allow an older answer to replace a newer spot", async () => {
    const answerFirst = pendingLookup();
    const answerSecond = pendingLookup();
    await renderPicker();

    await moveMap(10.31);
    await moveMap(10.32);
    await answerSecond(found("New address"));
    await answerFirst(found("Old address"));

    expect(sheet()).toMatchObject({ status: "ready", address: "New address" });
    expect(map()).toMatchObject({ latitude: 10.32, longitude: 123.88 });
  });

  it("keeps a searched place when an older map check fails later", async () => {
    const answer = pendingLookup();
    await renderPicker();

    await moveMap(10.31);
    await act(async () => {
      (BusinessLocationSearchSheet as jest.Mock).mock.lastCall[0].onPlaceSelect(
        place,
      );
    });
    await answer(failed);

    expect(sheet()).toMatchObject({
      status: "ready",
      address: "Selected place",
    });
    expect(map()).toMatchObject({
      latitude: 10.32,
      longitude: 123.89,
      followSelection: true,
    });
  });

  it("keeps a checked address when the merchant only zooms", async () => {
    await renderPicker(place);

    await moveMap(place.latitude, place.longitude);

    expect(reverseGeocode).not.toHaveBeenCalled();
    expect(sheet()).toMatchObject({
      status: "ready",
      address: "Selected place",
    });
  });

  it("leaves one address check a minute for the button", async () => {
    (reverseGeocode as jest.Mock).mockResolvedValue(found("Address"));
    await renderPicker();

    for (const latitude of [10.31, 10.32, 10.33, 10.34, 10.35]) {
      await moveMap(latitude);
    }
    expect(reverseGeocode).toHaveBeenCalledTimes(4);
    expect(sheet().status).toBe("unchecked");

    await act(async () => sheet().onCheck());
    expect(reverseGeocode).toHaveBeenLastCalledWith(10.35, 123.88);
    expect(sheet().status).toBe("ready");

    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    await moveMap(10.36);
    expect(reverseGeocode).toHaveBeenLastCalledWith(10.36, 123.88);
  });

  it("waits for the button while zoomed out, then zooms in on the spot", async () => {
    (reverseGeocode as jest.Mock).mockResolvedValue(found("Address"));
    await renderPicker();

    await moveMap(10.31, 123.88, false);
    expect(reverseGeocode).not.toHaveBeenCalled();
    expect(sheet().status).toBe("unchecked");

    await act(async () => sheet().onCheck());
    expect(sheet().status).toBe("ready");
    expect(map().followSelection).toBe(true);
  });

  it("keeps lookup failures distinct from an outside-area result", async () => {
    (reverseGeocode as jest.Mock)
      .mockResolvedValueOnce(failed)
      .mockResolvedValueOnce(found("Far away", false));
    const { onConfirm } = await renderPicker();

    await moveMap(10.29);
    expect(sheet().status).toBe("unavailable");

    await act(async () => sheet().onCheck());
    expect(sheet().status).toBe("outside");
    await act(async () => sheet().onConfirm());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("uses Business 1's persisted coordinate identically in Registration and Location Change", async () => {
    // Business 1 / LOCT_ID 2 in the local database: Point(x=longitude, y=latitude).
    const latitude = 10.299255281007682;
    const longitude = 123.90291843563318;
    useLocationChangeDraftStore.getState().reset();
    useLocationChangeDraftStore.getState().initialize({
      id: 1,
      location: {
        latitude,
        longitude,
        address: "Existing flat address",
        city: "Cebu City",
        province: "Cebu",
        postal_code: null,
        landmarks: [],
      },
    } as unknown as MerchantBusinessProfileResponse);
    const draft = useLocationChangeDraftStore.getState().location!;

    for (const initialLocation of [
      { ...place, latitude, longitude },
      toPickerLocation(draft),
    ]) {
      const { screen, onConfirm } = await renderPicker(initialLocation);
      expect(map()).toMatchObject({ latitude, longitude });
      expect(sheet().status).toBe("ready");
      await act(async () => sheet().onConfirm());
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ latitude, longitude }),
        false,
      );
      await act(async () => screen.unmount());
    }
    expect(reverseGeocode).not.toHaveBeenCalled();
  });

  describe("current location", () => {
    const gps = (latitude: number) => ({
      status: "available",
      location: { coords: { latitude, longitude: 123.9, accuracy: 10 } },
    });

    it("asks only after the tap, then pins and checks the spot", async () => {
      (reverseGeocode as jest.Mock).mockResolvedValue(found("My shop"));
      mockRefreshLocation.mockResolvedValue(gps(10.3));
      await renderPicker();

      // Cached mode reads the permission without asking for it.
      expect(mockUserLocation).toHaveBeenCalledWith({ mode: "cached" });
      expect(mockRefreshLocation).not.toHaveBeenCalled();

      await act(async () => currentLocation().onPress());
      expect(map()).toMatchObject({
        latitude: 10.3,
        longitude: 123.9,
        followSelection: true,
      });
      expect(sheet()).toMatchObject({ status: "ready", address: "My shop" });
      expect(currentLocation().isLocating).toBe(false);
    });

    it("does not move the pin away from a spot chosen while waiting", async () => {
      let locate: (value: unknown) => void = () => undefined;
      mockRefreshLocation.mockReturnValue(
        new Promise((resolve) => {
          locate = resolve;
        }),
      );
      (reverseGeocode as jest.Mock).mockResolvedValue(found("Chosen spot"));
      await renderPicker();

      await act(async () => {
        currentLocation().onPress();
      });
      await moveMap(10.33);
      await act(async () => locate(gps(10.3)));

      expect(map().latitude).toBe(10.33);
      expect(sheet().address).toBe("Chosen spot");
    });

    it("explains a denied permission and lets an interrupted check restart", async () => {
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
      pendingLookup();
      mockRefreshLocation.mockResolvedValue({
        status: "denied",
        location: null,
      });
      await renderPicker();

      await moveMap(10.31);
      expect(sheet().status).toBe("checking");
      await act(async () => currentLocation().onPress());

      expect(alert).toHaveBeenCalledWith(
        "Location Permission Needed",
        expect.any(String),
        expect.any(Array),
      );
      expect(sheet().status).toBe("unchecked");
    });
  });
});
