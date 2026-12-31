import { router } from "expo-router";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFormContext } from "react-hook-form";

import { useMerchantRegistrationStore } from "@/features/merchant/stores/merchantRegistrationStore";
import { MAX_SELECTED_LANDMARKS } from "@/features/merchant/constants/registration/map.constants";
import { MerchantRegistrationForm } from "@/features/merchant/validation/merchantRegistration.schema";
import type useRegistrationErrorScroll from "@/features/merchant/hooks/registration/useRegistrationErrorScroll";
import { cleanLandmarkNote } from "@/features/merchant/utils/landmarkNote.utils";
import useNearbyLandmarks from "@/features/merchant/hooks/location-selection/useNearbyLandmarks";
import { isDuplicateLandmarkName } from "@/features/merchant/validation/duplicateLandmark";
import { useAuthStore } from "@/features/auth/store/auth.store";
import {
  getAuthSessionGeneration,
  isAuthSessionCurrent,
} from "@/shared/api/authSessionGeneration.service";

import SelectedLandmarksSection from "./SelectedLandmarksSection";

/** Keeps the shared landmark selection surface bound to Registration state. */
export default function LandmarksSection({
  registerErrorScrollTarget,
}: {
  registerErrorScrollTarget: ReturnType<
    typeof useRegistrationErrorScroll
  >["registerErrorScrollTarget"];
}) {
  const {
    clearErrors,
    setValue,
    formState: { disabled, errors },
  } = useFormContext<MerchantRegistrationForm>();
  const selectedLandmarks = useMerchantRegistrationStore(
    (state) => state.selectedLandmarks,
  );
  const setSelectedLandmarks = useMerchantRegistrationStore(
    (state) => state.setSelectedLandmarks,
  );
  const setArrivalLandmark = useMerchantRegistrationStore(
    (state) => state.setArrivalLandmark,
  );
  const setLandmarkDirections = useMerchantRegistrationStore(
    (state) => state.setLandmarkDirections,
  );
  const directionsErrorTargets = useMemo(
    () =>
      Array.from({ length: MAX_SELECTED_LANDMARKS }, (_, index) =>
        registerErrorScrollTarget(`landmarks.${index}.access_directions`),
      ),
    [registerErrorScrollTarget],
  );
  const landmarksErrorTarget = useMemo(
    () =>
      registerErrorScrollTarget("landmarks.message", "landmarks.root.message"),
    [registerErrorScrollTarget],
  );
  const selectedLocation = useMerchantRegistrationStore(
    (state) => state.selectedLocation,
  );
  const nearbyLandmarksLoadFailed = useMerchantRegistrationStore(
    (state) => state.nearbyLandmarksLoadFailed,
  );
  const { searchNearbyLandmarks } = useNearbyLandmarks();
  const [isRetrying, setIsRetrying] = useState(false);
  const retryInFlight = useRef(false);
  const retryGeneration = useRef(0);
  const disabledRef = useRef(disabled);
  const mountedRef = useRef(false);

  useLayoutEffect(() => {
    disabledRef.current = disabled;
    if (disabled) {
      retryGeneration.current += 1;
    }
  }, [disabled]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function retryNearbyLandmarks() {
    if (disabledRef.current || retryInFlight.current || !selectedLocation) {
      return;
    }

    const ownerId = useAuthStore.getState().user?.id;
    const generation = getAuthSessionGeneration();
    const operation = retryGeneration.current;
    if (ownerId === undefined || !useAuthStore.getState().isAuthenticated) {
      return;
    }

    retryInFlight.current = true;
    setIsRetrying(true);
    try {
      const result = await searchNearbyLandmarks(
        selectedLocation.latitude,
        selectedLocation.longitude,
      );
      const current = useMerchantRegistrationStore.getState();
      const auth = useAuthStore.getState();
      if (
        !mountedRef.current ||
        disabledRef.current ||
        operation !== retryGeneration.current ||
        !auth.isAuthenticated ||
        auth.user?.id !== ownerId ||
        !isAuthSessionCurrent(generation) ||
        current.selectedLocation !== selectedLocation ||
        !result.success
      ) {
        return;
      }

      // Preserve current selections, including custom additions during Retry.
      const landmarks = [...current.selectedLandmarks];
      for (const landmark of result.landmarks) {
        if (landmarks.length >= MAX_SELECTED_LANDMARKS) break;
        if (
          landmarks.some((selected) => selected.id === landmark.id) ||
          isDuplicateLandmarkName(landmark.name, landmarks)
        ) {
          continue;
        }
        landmarks.push(landmark);
      }
      current.setSelectedLandmarks(landmarks);
      current.setNearbyLandmarksLoadFailed(false);
    } finally {
      retryInFlight.current = false;
      if (mountedRef.current) {
        setIsRetrying(false);
      }
    }
  }

  function updateDirections(id: string, directions: string) {
    if (disabled) return;

    setLandmarkDirections(id, directions);
    const landmarks = useMerchantRegistrationStore.getState().selectedLandmarks;
    setValue("landmarks", landmarks, { shouldDirty: true });

    const index = landmarks.findIndex((landmark) => landmark.id === id);
    if (cleanLandmarkNote(directions)) {
      clearErrors(`landmarks.${index}.access_directions`);
    }
  }

  function updateArrival(id: string | null) {
    if (disabled) return;

    setArrivalLandmark(id);
    setValue(
      "landmarks",
      useMerchantRegistrationStore.getState().selectedLandmarks,
      { shouldDirty: true },
    );
    clearErrors("landmarks");
  }

  const directionsErrors = selectedLandmarks.map(
    (_, index) => errors.landmarks?.[index]?.access_directions,
  );
  const hasOtherErrors = Object.keys(errors).some(
    (field) => field !== "landmarks",
  );

  return (
    <SelectedLandmarksSection
      selectedLandmarks={selectedLandmarks}
      location={selectedLocation}
      nearbyLandmarksLoadFailed={nearbyLandmarksLoadFailed}
      onRetryNearby={disabled ? undefined : () => void retryNearbyLandmarks()}
      isRetryingNearby={isRetrying}
      disabled={disabled}
      onDirectionsChange={updateDirections}
      onArrivalChange={updateArrival}
      error={errors.landmarks?.message ?? errors.landmarks?.root?.message}
      errorTarget={landmarksErrorTarget}
      directionsErrors={directionsErrors.map((error) => error?.message)}
      directionsErrorTargets={directionsErrorTargets}
      // Each failed save creates a new error object.
      directionsErrorSignal={
        hasOtherErrors ? undefined : directionsErrors.find(Boolean)
      }
      onRemove={(id) => {
        if (disabled) return;
        setSelectedLandmarks(
          selectedLandmarks.filter((landmark) => landmark.id !== id),
        );
        clearErrors("landmarks");
      }}
      onRestore={(landmark, index) => {
        if (disabled) return;
        setSelectedLandmarks([
          ...selectedLandmarks.slice(0, index),
          landmark,
          ...selectedLandmarks.slice(index),
        ]);
        clearErrors("landmarks");
      }}
      onAddCustom={() => {
        if (!disabled) {
          router.push("/(explorer)/merchant-registration/landmarks-picker");
        }
      }}
    />
  );
}
