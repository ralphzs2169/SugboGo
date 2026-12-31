import type { BottomSheetModal } from "@gorhom/bottom-sheet";
import { useEffect, useRef, useState } from "react";
import { Alert, Linking, View } from "react-native";
import Toast from "react-native-toast-message";

import useUserLocation from "@/shared/hooks/useUserLocation";
import type { ApiError } from "@/shared/types/apiResponse.types";
import { BusinessLocation } from "@/shared/types/BusinessLocation.types";
import { presentBottomSheet } from "@/shared/utils/presentBottomSheet.utils";
import { getRetryAfterMessage } from "@/shared/utils/retryAfterMessage";

import BusinessLocationSearchSheet from "../components/registration/location/BusinessLocationSearchSheet";
import ConfirmLocationSheet, {
  type PinStatus,
} from "../components/registration/location/ConfirmLocationSheet";
import CurrentLocationButton from "../components/registration/location/CurrentLocationButton";
import LocationPickerHeader from "../components/registration/location/LocationPickerHeader";
import LocationPickerMap from "../components/registration/location/LocationPickerMap";
import useBusinessReverseGeocode from "../hooks/location-selection/useBusinessReverseGeocode";

// Waits for small corrections to finish before looking up an address.
const ADDRESS_CHECK_DELAY_MS = 800;

// The server allows five address lookups a minute. Automatic ones stop one
// short, so the merchant can always check the final spot with the button.
const MAX_AUTOMATIC_CHECKS = 4;
const CHECK_WINDOW_MS = 60_000;

// Beyond this, the phone's position can easily be another building.
const PRECISE_ACCURACY_METERS = 50;

type BusinessLocationPickerScreenProps = {
  initialLocation: BusinessLocation | null;
  onConfirm: (location: BusinessLocation, addressLoadFailed: boolean) => void;
  onClose: () => void;
  isConfirming: boolean;
};

type Pin = {
  latitude: number;
  longitude: number;
  status: PinStatus;
  /** The checked location, once its address is known. */
  location: BusinessLocation | null;
  /** Whether the map should move to the pin, unless the map placed it. */
  followSelection: boolean;
};

function toCheckedPin(location: BusinessLocation, followSelection: boolean) {
  return {
    latitude: location.latitude,
    longitude: location.longitude,
    status: location.isWithinServiceArea ? "ready" : "outside",
    location,
    followSelection,
  } satisfies Pin;
}

/**
 * Provides a full-screen picker for the business location.
 *
 * Merchants move the map under a fixed pin, search for a place, or use their
 * current location. The picker keeps its selection to itself and only hands
 * over a checked location inside the service area after confirmation.
 */
export default function BusinessLocationPickerScreen({
  initialLocation,
  onConfirm,
  onClose,
  isConfirming,
}: BusinessLocationPickerScreenProps) {
  const searchSheetRef = useRef<BottomSheetModal>(null);
  const [pin, setPin] = useState<Pin | null>(() =>
    initialLocation ? toCheckedPin(initialLocation, true) : null,
  );
  const [isMoving, setIsMoving] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const { resolveCoordinates } = useBusinessReverseGeocode();
  // Cached mode never asks for permission until the merchant taps the button.
  const { refreshLocation } = useUserLocation({ mode: "cached" });

  // Grows with every selection, so a slower, older answer can be recognized
  // and ignored.
  const selectionId = useRef(0);
  const checkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const checkTimes = useRef<number[]>([]);
  const isZoomedIn = useRef(true);

  /** Starts a new selection and cancels everything about the previous one. */
  function beginSelection() {
    if (checkTimer.current) {
      clearTimeout(checkTimer.current);
      checkTimer.current = null;
    }
    return ++selectionId.current;
  }

  // Leaving the screen also ends any pending check or location request.
  useEffect(
    () => () => {
      if (checkTimer.current) {
        clearTimeout(checkTimer.current);
      }
      selectionId.current += 1;
    },
    [],
  );

  function handlePlaceSelect(location: BusinessLocation) {
    beginSelection();
    setPin(toCheckedPin(location, true));
  }

  /** Looks up the address and service area of a spot on the map. */
  async function checkAddress(
    latitude: number,
    longitude: number,
    followSelection: boolean,
  ) {
    const id = beginSelection();
    checkTimes.current.push(Date.now());
    setPin({
      latitude,
      longitude,
      status: "checking",
      location: null,
      followSelection,
    });

    try {
      const data = await resolveCoordinates(latitude, longitude);

      if (id !== selectionId.current) {
        return;
      }

      setPin(
        toCheckedPin(
          {
            latitude,
            longitude,
            ...data.address,
            isWithinServiceArea: data.is_within_service_area,
          },
          followSelection,
        ),
      );
    } catch (error) {
      if (id !== selectionId.current) {
        return;
      }

      const response = error as ApiError;

      if (response?.code === "RATE_LIMIT_EXCEEDED") {
        Toast.show({
          type: "error",
          text1: "Too many address checks",
          text2: getRetryAfterMessage(
            response.errors?.retry_after as number | undefined,
          ),
        });
      }

      console.error(
        "Failed to reverse geocode location:",
        response?.success === false ? response.message : error,
      );

      // A spot that was not checked cannot be confirmed.
      setPin({
        latitude,
        longitude,
        status:
          response?.code === "OUTSIDE_SERVICE_AREA" ? "outside" : "unavailable",
        location: null,
        followSelection,
      });
    }
  }

  function canCheckAutomatically() {
    const now = Date.now();
    checkTimes.current = checkTimes.current.filter(
      (time) => now - time < CHECK_WINDOW_MS,
    );
    return checkTimes.current.length < MAX_AUTOMATIC_CHECKS;
  }

  /** Selects the spot that the merchant moved or zoomed to under the pin. */
  function handleMapLocationSelect(
    latitude: number,
    longitude: number,
    zoomedIn: boolean,
  ) {
    isZoomedIn.current = zoomedIn;

    // Zooming in on a spot that was already checked changes nothing.
    if (
      pin &&
      pin.status !== "unchecked" &&
      pin.latitude === latitude &&
      pin.longitude === longitude
    ) {
      return;
    }

    beginSelection();
    setPin({
      latitude,
      longitude,
      status: "unchecked",
      location: null,
      followSelection: false,
    });

    // While browsing from far away, the merchant is still finding the area.
    if (zoomedIn && canCheckAutomatically()) {
      checkTimer.current = setTimeout(
        () => void checkAddress(latitude, longitude, false),
        ADDRESS_CHECK_DELAY_MS,
      );
    }
  }

  async function handleUseCurrentLocation() {
    const id = beginSelection();
    // The check that was just canceled can be started again with the button.
    setPin((current) =>
      current?.status === "checking"
        ? { ...current, status: "unchecked" }
        : current,
    );
    setIsLocating(true);

    try {
      const result = await refreshLocation();

      // The merchant left, or chose another spot in the meantime.
      if (id !== selectionId.current) {
        return;
      }

      if (result.status === "denied") {
        Alert.alert(
          "Location Permission Needed",
          "Allow location access in Settings, then try again. You can still search or move the map.",
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Open Settings",
              onPress: () => void Linking.openSettings().catch(() => undefined),
            },
          ],
        );
        return;
      }

      if (result.status !== "available") {
        Alert.alert(
          "Location unavailable",
          "Check that device location services are on, then try again. You can still search or move the map.",
        );
        return;
      }

      const { latitude, longitude, accuracy } = result.location.coords;

      if (accuracy === null || accuracy > PRECISE_ACCURACY_METERS) {
        Toast.show({
          type: "info",
          text1: "Your location is approximate",
          text2: "Move the map until the pin is on your entrance.",
        });
      }

      await checkAddress(latitude, longitude, true);
    } finally {
      setIsLocating(false);
    }
  }

  function handleConfirm() {
    if (pin?.status === "ready" && pin.location) {
      // A location request that is still running must not replace this choice.
      beginSelection();
      onConfirm(pin.location, false);
    }
  }

  return (
    <View className="flex-1 bg-background">
      <View className="flex-1">
        <LocationPickerMap
          latitude={pin?.latitude ?? null}
          longitude={pin?.longitude ?? null}
          followSelection={pin?.followSelection}
          onLocationSelect={isConfirming ? undefined : handleMapLocationSelect}
          onMovingChange={setIsMoving}
          interactionEnabled={!isConfirming}
          fullScreen
        />

        <CurrentLocationButton
          isLocating={isLocating}
          disabled={isConfirming}
          onPress={() => void handleUseCurrentLocation()}
        />
      </View>

      <LocationPickerHeader
        onSearch={() => presentBottomSheet(searchSheetRef)}
        onClose={onClose}
      />

      <ConfirmLocationSheet
        status={pin?.status ?? "none"}
        address={pin?.location?.formattedAddress ?? ""}
        isMoving={isMoving}
        isConfirming={isConfirming}
        onCheck={() => {
          if (pin) {
            // Checking from far away also zooms in, to show the exact spot.
            void checkAddress(pin.latitude, pin.longitude, !isZoomedIn.current);
          }
        }}
        onConfirm={handleConfirm}
      />

      <BusinessLocationSearchSheet
        sheetRef={searchSheetRef}
        onPlaceSelect={handlePlaceSelect}
      />
    </View>
  );
}
