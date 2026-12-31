import type { BottomSheetModal } from "@gorhom/bottom-sheet";
import { router } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { Text, View } from "react-native";

import { useMerchantRegistrationStore } from "@/features/merchant/stores/merchantRegistrationStore";
import {
  merchantRegistrationSchema,
  type MerchantRegistrationForm,
} from "@/features/merchant/validation/merchantRegistration.schema";
import useOpenAddressFields from "@/features/merchant/hooks/useOpenAddressFields";
import RHFFormInput from "@/shared/components/form/RHFFormInput";
import { presentBottomSheet } from "@/shared/utils/presentBottomSheet.utils";
import LandmarksSection from "../landmark/LandmarksSection";
import AddressLoadFailedState from "../location/AddressFailedLoadState";
import AddressSummaryCard from "../location/AddressSummaryCard";
import BarangaySelect from "../location/BarangaySelect";
import EditAddressSheet, {
  type AddressFieldConfig,
} from "../location/EditAddressSheet";
import LocationPickerMap from "../location/LocationPickerMap";
import RegistrationSection from "../RegistrationSection";
import useRegistrationErrorScroll from "@/features/merchant/hooks/registration/useRegistrationErrorScroll";
import type { ApplicationDetailResponse } from "../../../types/registration/registrationApi.types";
import DuplicateBusinessWarning from "../DuplicateBusinessWarning";

const REQUIRED_ADDRESS_FIELDS = [
  "streetAddress",
  "barangay",
  "city",
  "province",
] as const;
type RequiredAddressField = (typeof REQUIRED_ADDRESS_FIELDS)[number];

type AddressField = RequiredAddressField | "unit";

const ADDRESS_FORM_FIELDS: AddressFieldConfig<AddressField>[] = [
  {
    name: "streetAddress",
    label: "Street Address",
    required: true,
    placeholder: "e.g. Gov. Cuenco Avenue",
  },
  {
    name: "unit",
    label: "Unit / Building (Optional)",
    placeholder: "e.g. Unit 201, 2nd Floor",
  },
  { name: "barangay", label: "Barangay", required: true },
  {
    name: "city",
    label: "City / Municipality",
    required: true,
    placeholder: "e.g. Cebu City",
    halfWidth: true,
  },
  {
    name: "province",
    label: "Province",
    required: true,
    placeholder: "e.g. Cebu",
    halfWidth: true,
  },
];

/** Explains each required address detail that is missing or too short. */
function getAddressErrors(
  address: Record<RequiredAddressField, string> | null,
) {
  const errors: Partial<Record<RequiredAddressField, string>> = {};
  for (const field of REQUIRED_ADDRESS_FIELDS) {
    const result = merchantRegistrationSchema.shape[field].safeParse(
      address?.[field],
    );
    if (!result.success) {
      errors[field] = result.error.issues[0]?.message;
    }
  }
  return errors;
}

type BusinessLocationStepProps = {
  application?: ApplicationDetailResponse | null;
  registerErrorScrollTarget: ReturnType<
    typeof useRegistrationErrorScroll
  >["registerErrorScrollTarget"];
};

/**
 * Displays the business location step of the merchant
 * registration flow.
 *
 * The confirmed business location is displayed as a
 * map preview. Merchants can reopen the full-screen
 * location picker at any time to select a different
 * location.
 *
 * Until a location is pinned, only the map is shown.
 * The detected address then appears as a short summary
 * that is edited in a sheet, and only its missing details
 * open as fields inside the summary.
 *
 * Address fields are initially populated from the
 * confirmed location, but subsequent user edits are
 * restored from the persisted address stored in the
 * registration state. This preserves manual address
 * changes when navigating between registration steps
 * or revisiting the location step.
 *
 * Location and address validation errors are shown
 * only after the user attempts to continue.
 */
export default function BusinessLocationStep({
  application = null,
  registerErrorScrollTarget,
}: BusinessLocationStepProps) {
  const {
    setValue,
    formState: { errors, disabled },
    clearErrors,
  } = useFormContext<MerchantRegistrationForm>();

  const [streetAddress, unit, barangay, city, province] = useWatch<
    MerchantRegistrationForm,
    ["streetAddress", "unit", "barangay", "city", "province"]
  >({
    name: ["streetAddress", "unit", "barangay", "city", "province"],
  });

  const selectedLocation = useMerchantRegistrationStore(
    (state) => state.selectedLocation,
  );

  const selectedAddress = useMerchantRegistrationStore(
    (state) => state.selectedAddress,
  );

  const selectedLandmarks = useMerchantRegistrationStore(
    (state) => state.selectedLandmarks,
  );

  const addressLoadFailed = useMerchantRegistrationStore(
    (state) => state.addressLoadFailed,
  );

  const addressLoadFailures = useMerchantRegistrationStore(
    (state) => state.addressLoadFailures,
  );

  const hasSelectedLocation = selectedLocation !== null;
  const locationError = errors.latitude?.message ?? errors.longitude?.message;

  const addressSheetRef = useRef<BottomSheetModal>(null);
  const { openFields, closeCompleted } =
    useOpenAddressFields<RequiredAddressField>({
      source: selectedAddress,
      missingFields: Object.keys(
        getAddressErrors(selectedAddress),
      ) as RequiredAddressField[],
      invalidFields: REQUIRED_ADDRESS_FIELDS.filter((field) => errors[field]),
    });

  function saveAddress(changes: Partial<Record<AddressField, string>>) {
    const changedFields = Object.keys(changes) as AddressField[];
    for (const field of changedFields) {
      setValue(field, changes[field] ?? "", {
        shouldDirty: true,
        shouldValidate: true,
      });
    }
    closeCompleted(
      REQUIRED_ADDRESS_FIELDS.filter((field) => changedFields.includes(field)),
    );
  }

  /**
   * Synchronizes the registration form with the currently
   * selected business location.
   *
   * Geographic coordinates always come from the confirmed
   * map location, while editable address fields are
   * restored from the persisted registration state so
   * manual edits are preserved when returning to this
   * step.
   */
  const updateFormLocation = useCallback(() => {
    if (!selectedLocation) {
      return;
    }

    setValue("latitude", selectedLocation.latitude, { shouldValidate: false });
    setValue("longitude", selectedLocation.longitude, {
      shouldValidate: false,
    });

    // Restore the latest editable address instead of the
    // original reverse-geocoded address from the location.
    if (selectedAddress) {
      setValue("province", selectedAddress.province, {
        shouldValidate: false,
      });

      setValue("city", selectedAddress.city, {
        shouldValidate: false,
      });

      setValue("barangay", selectedAddress.barangay, {
        shouldValidate: false,
      });

      setValue("streetAddress", selectedAddress.streetAddress, {
        shouldValidate: false,
      });

      setValue("unit", selectedAddress.unit, {
        shouldValidate: false,
      });
    }

    // A new location starts a fresh validation state.
    clearErrors([
      "latitude",
      "longitude",
      "province",
      "city",
      "barangay",
      "streetAddress",
      "unit",
    ]);
  }, [selectedLocation, selectedAddress, setValue, clearErrors]);

  // Restore the saved location and address whenever this
  // step is mounted or the selected location changes.
  useEffect(() => {
    updateFormLocation();
  }, [updateFormLocation]);

  useEffect(() => {
    setValue("landmarks", selectedLandmarks, {
      shouldValidate: false,
    });
  }, [selectedLandmarks, setValue]);

  /**
   * Opens the full-screen location picker and clears
   * any existing location error.
   */
  const handleOpenLocationPicker = () => {
    if (disabled) return;
    clearErrors(["latitude", "longitude"]);

    router.push("/(explorer)/merchant-registration/location-picker");
  };

  return (
    <>
      {/* Business Location */}
      <RegistrationSection
        icon="map-marker-radius-outline"
        title="Pin Your Business Location"
        description={
          hasSelectedLocation
            ? "Place the pin as close as possible to your actual business location."
            : "Everything else in this step is filled in from your pin."
        }
        showBorder={false}
      >
        <DuplicateBusinessWarning application={application} />
        <View
          {...registerErrorScrollTarget("latitude", "longitude")}
          className={`overflow-hidden rounded-2xl border ${
            locationError
              ? "border-text-error"
              : hasSelectedLocation
                ? "border-transparent"
                : "border-border-primary"
          }`}
        >
          <LocationPickerMap
            latitude={selectedLocation?.latitude ?? null}
            longitude={selectedLocation?.longitude ?? null}
            onOpenPicker={handleOpenLocationPicker}
          />
        </View>

        {locationError && (
          <Text className="mt-1 text-xs font-medium text-text-error">
            {locationError}
          </Text>
        )}
      </RegistrationSection>

      {hasSelectedLocation && (
        <>
          {/* Address Details */}
          <RegistrationSection
            icon="home-map-marker"
            title="Address Details"
            description="Check that this is right. Tap Edit to correct it or add a unit or building."
          >
            {addressLoadFailed && <AddressLoadFailedState />}

            <AddressSummaryCard
              address={[unit, streetAddress]
                .map((part) => part?.trim())
                .filter(Boolean)
                .join(", ")}
              barangay={barangay}
              city={city}
              province={province}
              disabled={disabled}
              onEdit={() => presentBottomSheet(addressSheetRef)}
            >
              {openFields.length > 0 && (
                <>
                  {openFields.includes("streetAddress") && (
                    <View {...registerErrorScrollTarget("streetAddress")}>
                      <RHFFormInput
                        name="streetAddress"
                        label="Street Address"
                        required
                        placeholder="e.g. Gov. Cuenco Avenue"
                        helperText={
                          addressLoadFailures.streetAddress
                            ? "Unable to detect automatically. Please enter it manually."
                            : undefined
                        }
                        minLength={5}
                        showCharacterCount
                      />
                    </View>
                  )}

                  {openFields.includes("barangay") && (
                    <View {...registerErrorScrollTarget("barangay")}>
                      <BarangaySelect
                        value={barangay}
                        disabled={disabled}
                        error={errors.barangay?.message}
                        onChange={(value) =>
                          setValue("barangay", value, {
                            shouldDirty: true,
                            shouldValidate: true,
                          })
                        }
                      />
                    </View>
                  )}

                  {openFields.includes("city") && (
                    <View {...registerErrorScrollTarget("city")}>
                      <RHFFormInput
                        name="city"
                        label="City / Municipality"
                        required
                        placeholder="e.g. Cebu City"
                        helperText={
                          addressLoadFailures.city
                            ? "Unable to detect automatically. Please enter it manually."
                            : undefined
                        }
                        minLength={2}
                        showCharacterCount
                      />
                    </View>
                  )}

                  {openFields.includes("province") && (
                    <View {...registerErrorScrollTarget("province")}>
                      <RHFFormInput
                        name="province"
                        label="Province"
                        required
                        placeholder="e.g. Cebu"
                        helperText={
                          addressLoadFailures.province
                            ? "Unable to detect automatically. Please enter it manually."
                            : undefined
                        }
                        minLength={2}
                        showCharacterCount
                      />
                    </View>
                  )}
                </>
              )}
            </AddressSummaryCard>

            <EditAddressSheet<AddressField>
              sheetRef={addressSheetRef}
              fields={ADDRESS_FORM_FIELDS}
              values={{ streetAddress, unit, barangay, city, province }}
              errors={{
                streetAddress: errors.streetAddress?.message,
                barangay: errors.barangay?.message,
                city: errors.city?.message,
                province: errors.province?.message,
              }}
              validate={getAddressErrors}
              onSave={saveAddress}
            />
          </RegistrationSection>

          <LandmarksSection
            registerErrorScrollTarget={registerErrorScrollTarget}
          />
        </>
      )}
    </>
  );
}
