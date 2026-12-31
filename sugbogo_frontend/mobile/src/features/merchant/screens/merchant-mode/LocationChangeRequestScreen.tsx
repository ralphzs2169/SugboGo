import AddressSummaryCard from "../../components/registration/location/AddressSummaryCard";
import BarangaySelect from "../../components/registration/location/BarangaySelect";
import EditAddressSheet, {
  type AddressFieldConfig,
} from "../../components/registration/location/EditAddressSheet";
import type { BottomSheetModal } from "@gorhom/bottom-sheet";
import {
  isCebuCityBarangay,
  replaceAddressBarangay,
} from "../../utils/cebuCityBarangays";
import MerchantBusinessStatusNotice from "../../components/business-profile/MerchantBusinessStatusNotice";
import { router, type Href } from "expo-router";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";

import AppText from "@/shared/components/AppText";
import { theme } from "@/constants/theme";
import Button from "@/shared/components/Button";
import ErrorState from "@/shared/components/ErrorState";
import { cleanLandmarkNote } from "../../utils/landmarkNote.utils";
import FormInput from "@/shared/components/form/FormInput";
import MerchantChangeRequestSkeleton from "../../components/change-requests/MerchantChangeRequestSkeleton";
import useOpenAddressFields from "../../hooks/useOpenAddressFields";
import useMerchantEditorExit from "../../hooks/useMerchantEditorExit";
import ConfirmModal from "@/shared/components/modals/ConfirmModal";
import useQueryErrorNotification from "@/shared/hooks/useQueryErrorNotification";
import type { ApiError } from "@/shared/types/apiResponse.types";
import { handleSystemError } from "@/shared/utils/apiErrors";
import { presentBottomSheet } from "@/shared/utils/presentBottomSheet.utils";

import LocationChangeReviewSections from "../../components/location-change/LocationChangeReviewSections";
import MerchantChangeReasonCard from "../../components/change-requests/MerchantChangeReasonCard";
import MerchantChangeCooldownState from "../../components/change-requests/MerchantChangeCooldownState";
import SelectedLandmarksSection from "../../components/registration/landmark/SelectedLandmarksSection";
import LocationPickerMap from "../../components/registration/location/LocationPickerMap";
import RegistrationSection from "../../components/registration/RegistrationSection";
import useMerchantBusinessProfile from "../../hooks/business-profile/useMerchantBusinessProfile";
import {
  useMerchantLocationChangeRequests,
  useSubmitMerchantLocationChange,
} from "../../hooks/location-change/useMerchantLocationChanges";
import useMerchantChangeEligibilityRefresh from "../../hooks/change-requests/useMerchantChangeEligibilityRefresh";
import { useLocationChangeDraftStore } from "../../stores/locationChangeDraftStore";
import { useLocationChangeReviewStore } from "../../stores/locationChangeReviewStore";
import type { LocationChangeLocation } from "../../types/locationChange.types";
import {
  buildLocationChangePayload,
  liveLocationProposal,
  locationProposalChanged,
  locationPayloadSignature,
} from "../../utils/locationChange.utils";
import { validateMerchantChangeReason } from "../../utils/merchantChangeReason";

const ADDRESS_FIELDS = [
  "address",
  "barangay",
  "city",
  "province",
  "postal_code",
] as const;
type AddressField = (typeof ADDRESS_FIELDS)[number];

const ADDRESS_FORM_FIELDS: AddressFieldConfig<AddressField>[] = [
  {
    name: "address",
    label: "Address",
    required: true,
    maxLength: 255,
    placeholder: "Street address or building name",
  },
  { name: "barangay", label: "Barangay", required: true },
  {
    name: "city",
    label: "City / Municipality",
    required: true,
    maxLength: 100,
    halfWidth: true,
  },
  {
    name: "province",
    label: "Province",
    required: true,
    maxLength: 100,
    halfWidth: true,
  },
  {
    name: "postal_code",
    label: "Postal code (Optional)",
    maxLength: 10,
    keyboardType: "numbers-and-punctuation",
  },
];

/** Reads the address as form text, without empty values. */
function toAddressValues(
  location: LocationChangeLocation,
): Record<AddressField, string> {
  return {
    address: location.address,
    barangay: location.barangay ?? "",
    city: location.city,
    province: location.province,
    postal_code: location.postal_code ?? "",
  };
}

/** Changes one detail, also where the address text repeats the barangay. */
function changeAddress<Address extends { address: string }>(
  location: Address,
  field: AddressField,
  value: string,
): Address {
  return {
    ...location,
    ...(field === "barangay" && {
      address: replaceAddressBarangay(location.address, value),
    }),
    [field]: value,
  };
}

/** Explains each required address detail that is missing, by field. */
function getAddressErrors(location: Record<AddressField, string>) {
  const errors: Partial<Record<AddressField, string>> = {};

  if (!location.address.trim()) {
    errors.address = "Address is required.";
  }

  if (!isCebuCityBarangay(location.barangay)) {
    errors.barangay = "Select a valid Cebu City barangay.";
  }

  if (!location.city.trim()) {
    errors.city = "City is required.";
  }

  if (!location.province.trim()) {
    errors.province = "Province is required.";
  }

  return errors;
}

/** Lists the address fields that still need attention. */
function getUnfinishedFields(location: LocationChangeLocation | null) {
  return location
    ? (Object.keys(
        getAddressErrors(toAddressValues(location)),
      ) as AddressField[])
    : [];
}

/**
 * Allows merchants to prepare and submit a business location change request.
 *
 * Initializes the form from the live business listing, enables review only
 * when location or landmark changes exist, and presents the proposed and
 * current live locations before submission. The live listing is never
 * modified directly.
 */
export default function LocationChangeRequestScreen() {
  const insets = useSafeAreaInsets();
  const submittingRef = useRef(false);
  const submittedRef = useRef(false);
  const leavingRef = useRef(false);

  const [isReviewing, setIsReviewing] = useState(false);
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [directionsErrorSignal, setDirectionsErrorSignal] = useState(0);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();

  const {
    statusQuery,
    business,
    isLoading: isProfileLoading,
    error: profileError,
    refetch: refetchProfile,
  } = useMerchantBusinessProfile();

  const {
    eligibility,
    pendingRequest,
    hasData: hasRequestsData,
    isLoading: isRequestsLoading,
    error: requestsError,
    refetch: refetchRequests,
  } = useMerchantLocationChangeRequests();
  useMerchantChangeEligibilityRefresh(eligibility, refetchRequests);

  const submitRequest = useSubmitMerchantLocationChange();

  const location = useLocationChangeDraftStore((state) => state.location);
  const landmarks = useLocationChangeDraftStore((state) => state.landmarks);
  const baselineKey = useLocationChangeDraftStore((state) => state.baselineKey);

  const nearbyLoadFailed = useLocationChangeDraftStore(
    (state) => state.nearbyLandmarksLoadFailed,
  );

  const initialize = useLocationChangeDraftStore((state) => state.initialize);
  const setLocation = useLocationChangeDraftStore((state) => state.setLocation);
  const setLandmarks = useLocationChangeDraftStore(
    (state) => state.setLandmarks,
  );
  const reset = useLocationChangeDraftStore((state) => state.reset);

  const setReviewPreview = useLocationChangeReviewStore(
    (state) => state.setPreview,
  );

  const addressSheetRef = useRef<BottomSheetModal>(null);
  const { openFields, closeCompleted } = useOpenAddressFields<AddressField>({
    source: location && `${location.latitude},${location.longitude}`,
    missingFields: getUnfinishedFields(location),
    invalidFields: ADDRESS_FIELDS.filter((field) => fieldErrors[field]),
  });

  const hasChanges = Boolean(
    business &&
    location &&
    locationPayloadSignature(
      buildLocationChangePayload(location, landmarks),
    ) !== baselineKey,
  );

  const exit = useMerchantEditorExit(
    hasChanges || Boolean(reason.trim()),
    submitRequest.isPending || isSubmittingRequest,
    () => submittingRef.current,
  );
  const requestExit = () => {
    if (submittingRef.current || submittedRef.current) return;
    if (!hasChanges && !reason.trim()) {
      leavingRef.current = true;
      reset();
    }
    exit.requestExit();
  };

  useEffect(
    () => () => {
      if (submittedRef.current) {
        reset();
      }
    },
    [reset],
  );

  useQueryErrorNotification({
    error: profileError || requestsError,
    toastId: "location-change-form-error",
    title: "Unable to load location request",
    fallbackMessage: "Please try again.",
  });

  useEffect(() => {
    if (
      !leavingRef.current &&
      !submittedRef.current &&
      business &&
      business.status === "active" &&
      hasRequestsData &&
      eligibility?.can_submit &&
      !pendingRequest
    ) {
      initialize(business);
    }
  }, [
    business,
    hasChanges,
    eligibility?.can_submit,
    hasRequestsData,
    initialize,
    pendingRequest,
  ]);

  function updateAddress(field: AddressField, value: string) {
    if (!location) {
      return;
    }

    setLocation(changeAddress(location, field, value));
    setFieldErrors((errors) => ({ ...errors, [field]: "" }));
    setFormError(undefined);
  }

  function saveAddress(changes: Partial<Record<AddressField, string>>) {
    if (!location) {
      return;
    }

    const changedFields = Object.keys(changes) as AddressField[];
    setLocation({ ...location, ...changes });
    setFieldErrors((errors) => ({
      ...errors,
      ...Object.fromEntries(changedFields.map((field) => [field, ""])),
    }));
    setFormError(undefined);
    closeCompleted(changedFields);
  }

  function reviewRequest() {
    if (!business || !location || submitRequest.isPending) {
      return;
    }

    const errors: Record<string, string> = getAddressErrors(
      toAddressValues(location),
    );

    if (landmarks.length > 5) {
      errors.landmarks = "Select up to 5 landmarks.";
    }

    if (
      landmarks.some(
        (landmark) =>
          landmark.is_arrival_point &&
          !cleanLandmarkNote(landmark.access_directions),
      )
    ) {
      errors.arrivalDirections = "Enter walking directions.";
    }
    setFieldErrors(errors);

    if (Object.keys(errors).length > 0) {
      // Open the landmark only when nothing above it needs attention first.
      if (Object.keys(errors).join() === "arrivalDirections") {
        setDirectionsErrorSignal((count) => count + 1);
      }
      setFormError("Review the highlighted location details.");
      return;
    }

    const payload = buildLocationChangePayload(location, landmarks);

    if (!locationProposalChanged(business, payload)) {
      setFormError("Change the location or landmarks before continuing.");
      return;
    }

    setFormError(undefined);
    setIsReviewing(true);
  }

  async function submitValues() {
    if (
      !business ||
      !location ||
      submittingRef.current ||
      submitRequest.isPending ||
      isSubmittingRequest
    ) {
      return;
    }

    const validationError = validateMerchantChangeReason(reason);
    if (validationError) {
      setReasonError(validationError);
      return;
    }

    submittingRef.current = true;
    setIsSubmittingRequest(true);

    try {
      const result = await submitRequest.mutateAsync({
        ...buildLocationChangePayload(location, landmarks),
        reason: reason.trim(),
      });

      Toast.show({
        type: "success",
        text1: "Location request submitted",
      });

      submittedRef.current = true;
      const navigated = exit.finish(() =>
        router.replace(
          `/(merchant)/business-update-requests/location/${result.id}` as Href,
        ),
      );
      if (!navigated) {
        submittedRef.current = false;
        setIsSubmittingRequest(false);
      }
    } catch (error) {
      setIsSubmittingRequest(false);
      const response = error as ApiError;
      const cooldownBlocked = response.errors?.reason?.[0] === "cooldown";

      if (cooldownBlocked) {
        await refetchRequests();
        Toast.show({
          type: "info",
          text1: "Location change temporarily unavailable",
          text2: response.message,
        });
        return;
      }

      const serverReasonError = response.errors?.reason?.[0];
      if (serverReasonError) {
        setReasonError(serverReasonError);
        return;
      }

      if (response.message?.includes("already pending")) {
        void refetchRequests();
      }

      if (!handleSystemError(response)) {
        const errors = response.errors ?? {};
        const locationErrors = errors.proposed_location;
        const mappedErrors: Record<string, string> = {};

        for (const field of ADDRESS_FIELDS) {
          const message =
            errors[field]?.[0] ?? errors[`proposed_location.${field}`]?.[0];

          if (message) {
            mappedErrors[field] = message;
          }
        }

        const landmarkError = errors.proposed_landmarks?.[0];

        if (landmarkError) {
          mappedErrors.landmarks = landmarkError;
        }

        setFieldErrors(mappedErrors);

        if (Object.keys(mappedErrors).length > 0) {
          setIsReviewing(false);
        }

        setFormError(
          locationErrors?.[0] ||
            response.message ||
            "Unable to submit the request.",
        );
      }
    } finally {
      submittingRef.current = false;
    }
  }

  function viewLocation(
    title: string,
    snapshot: LocationChangeLocation,
    selectedLandmarks: Parameters<typeof setReviewPreview>[2],
  ) {
    setReviewPreview(title, snapshot, selectedLandmarks);

    router.push("/(merchant)/location-change/review-landmarks" as Href);
  }

  const discardDialog = (
    <ConfirmModal
      visible={exit.showDiscard}
      title="Discard location request?"
      message="Your current live location and landmarks will remain unchanged."
      confirmText="Discard"
      destructive
      cancelText="Keep Editing"
      onCancel={exit.keepEditing}
      onConfirm={() => {
        if (submittingRef.current) return;
        leavingRef.current = true;
        reset();
        exit.discard();
      }}
    />
  );

  if (!business || (!hasRequestsData && !isRequestsLoading)) {
    if (
      (isProfileLoading && !profileError) ||
      (isRequestsLoading && !hasRequestsData && !requestsError)
    ) {
      return (
        <>
          <MerchantChangeRequestSkeleton variant="location" />
          {discardDialog}
        </>
      );
    }

    return (
      <>
        <ErrorState
          title="Unable to load location request"
          description="Please try again."
          primaryActionTitle="Retry"
          onPrimaryAction={() =>
            void Promise.all([refetchProfile(), refetchRequests()])
          }
          secondaryActionTitle="Go Back"
          onSecondaryAction={requestExit}
        />
        {discardDialog}
      </>
    );
  }

  if (isRequestsLoading && !hasRequestsData) {
    return (
      <>
        <MerchantChangeRequestSkeleton variant="location" />
        {discardDialog}
      </>
    );
  }

  if (pendingRequest && !isSubmittingRequest) {
    return (
      <>
        <ErrorState
          title="Pending Admin review"
          description="A location change request is already pending. Your current business location remains visible until approval."
          primaryActionTitle="View Request"
          onPrimaryAction={() => {
            reset();
            router.replace(
              `/(merchant)/business-update-requests/location/${pendingRequest.id}` as Href,
            );
          }}
        />
        {discardDialog}
      </>
    );
  }

  if (business.status !== "active") {
    return (
      <>
        <MerchantBusinessStatusNotice query={statusQuery} />
        <ErrorState
          title="Location changes unavailable"
          description="Your business must be active to request a location change."
          primaryActionTitle="Go Back"
          onPrimaryAction={requestExit}
        />
        {discardDialog}
      </>
    );
  }

  if (
    eligibility?.reason === "cooldown" &&
    eligibility.cooldown_until &&
    eligibility.last_approved_request_id
  ) {
    return (
      <>
        <MerchantChangeCooldownState
          description="Your recent location and landmarks change was approved. You can submit another request after the waiting period."
          cooldownDurationHours={eligibility.cooldown_duration_hours}
          cooldownUntil={eligibility.cooldown_until}
          onViewApprovedRequest={() => {
            reset();
            router.push(
              `/(merchant)/business-update-requests/location/${eligibility.last_approved_request_id}` as Href,
            );
          }}
          onGoBack={() => {
            reset();
            router.back();
          }}
        />
        {discardDialog}
      </>
    );
  }

  if (!location) {
    return (
      <>
        <MerchantChangeRequestSkeleton variant="location" />
        {discardDialog}
      </>
    );
  }

  const currentLiveLocation = liveLocationProposal(business.location);

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      className="flex-1 bg-background"
    >
      <ScrollView
        className="flex-1"
        contentContainerClassName="pt-2"
        contentContainerStyle={{ paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {profileError || requestsError ? (
          <ErrorState
            size="section"
            title="Unable to refresh location request"
            description="Showing your current draft."
            primaryActionTitle="Retry"
            onPrimaryAction={() =>
              void Promise.all([
                ...(profileError ? [refetchProfile()] : []),
                ...(requestsError ? [refetchRequests()] : []),
              ])
            }
          />
        ) : null}
        {isReviewing ? (
          <>
            <LocationChangeReviewSections
              currentLocation={currentLiveLocation}
              proposedLocation={location}
              currentLandmarks={business.location.landmarks}
              proposedLandmarks={landmarks}
              showApprovalContext={false}
              onViewCurrent={() =>
                viewLocation(
                  "Current business pin",
                  currentLiveLocation,
                  business.location.landmarks,
                )
              }
              onViewProposed={() =>
                viewLocation(
                  "Requested location and landmarks",
                  location,
                  landmarks,
                )
              }
            />
            <MerchantChangeReasonCard
              disabled={submitRequest.isPending || isSubmittingRequest}
              value={reason}
              onChangeText={(value) => {
                if (submittingRef.current || submittedRef.current) return;
                setReason(value);
                setReasonError(undefined);
              }}
              placeholder="e.g., We've relocated, or our current location details are inaccurate."
              error={reasonError}
            />
            <View className="mt-3 flex-row items-start px-6">
              <MaterialCommunityIcons
                name="information-outline"
                size={18}
                color={theme.extends.colors.text.secondary}
              />
              <AppText className="ml-2 flex-1 text-xs leading-5 text-text-secondary">
                Your current business location and landmarks will remain live
                until this request is approved.
              </AppText>
            </View>
          </>
        ) : (
          <>
            {/* Location selection */}
            <RegistrationSection
              title="Business location"
              description="Select a new location or keep your pin and update nearby landmarks."
              icon="map-marker-outline"
            >
              <View className="overflow-hidden rounded-2xl">
                <LocationPickerMap
                  latitude={location.latitude}
                  longitude={location.longitude}
                  onOpenPicker={() =>
                    router.push("/(merchant)/location-change/picker" as Href)
                  }
                />
              </View>
            </RegistrationSection>

            {/* Address details */}
            <RegistrationSection
              title="Address details"
              description="Check that this is right. Tap Edit to correct it."
              icon="home-map-marker"
            >
              <AddressSummaryCard
                address={location.address}
                barangay={location.barangay ?? ""}
                city={location.city}
                province={location.province}
                disabled={submitRequest.isPending || isSubmittingRequest}
                onEdit={() => presentBottomSheet(addressSheetRef)}
              >
                {openFields.length > 0 && (
                  <>
                    {openFields.includes("address") && (
                      <FormInput
                        label="Address"
                        required
                        value={location.address}
                        onChangeText={(value) =>
                          updateAddress("address", value)
                        }
                        error={fieldErrors.address}
                        maxLength={255}
                        placeholder="Street address or building name"
                      />
                    )}

                    {openFields.includes("barangay") && (
                      <BarangaySelect
                        value={location.barangay ?? ""}
                        onChange={(value) => updateAddress("barangay", value)}
                        error={fieldErrors.barangay}
                        disabled={
                          submitRequest.isPending || isSubmittingRequest
                        }
                      />
                    )}

                    {openFields.includes("city") && (
                      <FormInput
                        label="City / Municipality"
                        required
                        value={location.city}
                        onChangeText={(value) => updateAddress("city", value)}
                        error={fieldErrors.city}
                        maxLength={100}
                      />
                    )}

                    {openFields.includes("province") && (
                      <FormInput
                        label="Province"
                        required
                        value={location.province}
                        onChangeText={(value) =>
                          updateAddress("province", value)
                        }
                        error={fieldErrors.province}
                        maxLength={100}
                      />
                    )}

                    {openFields.includes("postal_code") && (
                      <FormInput
                        label="Postal code (Optional)"
                        value={location.postal_code ?? ""}
                        onChangeText={(value) =>
                          updateAddress("postal_code", value)
                        }
                        error={fieldErrors.postal_code}
                        maxLength={10}
                        keyboardType="numbers-and-punctuation"
                      />
                    )}
                  </>
                )}
              </AddressSummaryCard>

              <EditAddressSheet
                sheetRef={addressSheetRef}
                fields={ADDRESS_FORM_FIELDS}
                values={toAddressValues(location)}
                errors={fieldErrors}
                validate={getAddressErrors}
                applyChange={changeAddress}
                onSave={saveAddress}
              />
            </RegistrationSection>

            {/* Landmark selection */}
            <SelectedLandmarksSection
              selectedLandmarks={landmarks}
              location={location}
              nearbyLandmarksLoadFailed={nearbyLoadFailed}
              disabled={submitRequest.isPending || isSubmittingRequest}
              directionsErrors={landmarks.map((landmark) =>
                landmark.is_arrival_point
                  ? fieldErrors.arrivalDirections
                  : undefined,
              )}
              directionsErrorSignal={directionsErrorSignal}
              error={fieldErrors.landmarks}
              onDirectionsChange={(id, directions) => {
                setLandmarks(
                  landmarks.map((landmark) =>
                    landmark.id === id
                      ? { ...landmark, access_directions: directions }
                      : landmark,
                  ),
                );
                if (cleanLandmarkNote(directions)) {
                  setFormError(undefined);
                  setFieldErrors((errors) => ({
                    ...errors,
                    arrivalDirections: "",
                  }));
                }
              }}
              onRemove={(id) => {
                setLandmarks(
                  landmarks.filter((landmark) => landmark.id !== id),
                );
                setFormError(undefined);
              }}
              onRestore={(landmark, index) =>
                setLandmarks([
                  ...landmarks.slice(0, index),
                  landmark,
                  ...landmarks.slice(index),
                ])
              }
              onArrivalChange={(id) => {
                useLocationChangeDraftStore.getState().setArrivalLandmark(id);
                setFormError(undefined);
                setFieldErrors((errors) => ({
                  ...errors,
                  arrivalDirections: "",
                }));
              }}
              onAddCustom={() =>
                router.push(
                  "/(merchant)/location-change/landmarks-picker" as Href,
                )
              }
            />
          </>
        )}

        {/* Form feedback */}
        {formError ? (
          <AppText className="mt-4 px-6 text-sm text-text-error">
            {formError}
          </AppText>
        ) : null}
      </ScrollView>

      {/* Review and submission actions */}
      <View
        className="flex-row gap-3 border-t border-border-primary bg-surface px-5 pt-3"
        style={{ paddingBottom: Math.max(insets.bottom, 12) }}
      >
        <Button
          title={isReviewing ? "Edit" : "Cancel"}
          variant="outline"
          className="flex-1"
          onPress={() => {
            if (isReviewing) {
              setIsReviewing(false);
              return;
            }

            requestExit();
          }}
          disabled={submitRequest.isPending || isSubmittingRequest}
          rounded="full"
        />

        <Button
          title={isReviewing ? "Submit Request" : "Review Changes"}
          className="flex-1"
          onPress={() => (isReviewing ? void submitValues() : reviewRequest())}
          disabled={
            submitRequest.isPending ||
            isSubmittingRequest ||
            (!isReviewing && !hasChanges)
          }
          loading={submitRequest.isPending || isSubmittingRequest}
          rounded="full"
        />
      </View>

      {/* Discard confirmation */}
      {discardDialog}
    </KeyboardAvoidingView>
  );
}
