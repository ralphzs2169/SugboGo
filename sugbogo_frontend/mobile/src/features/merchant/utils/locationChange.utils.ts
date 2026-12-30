import {
  replaceAddressBarangay,
  toOfficialBarangay,
} from "./cebuCityBarangays";
import type {
  MerchantBusinessLocation,
  MerchantBusinessProfileResponse,
} from "../types/merchantBusinessProfile.types";
import type {
  LocationChangeLocation,
  SubmitLocationChangePayload,
} from "../types/locationChange.types";
import type {
  BusinessLandmark,
  BusinessLocation,
} from "@/shared/types/BusinessLocation.types";

export function liveLocationProposal(
  location: MerchantBusinessLocation,
): LocationChangeLocation {
  return {
    latitude: location.latitude,
    longitude: location.longitude,
    address: location.address,
    barangay: location.barangay ?? "",
    city: location.city,
    province: location.province,
    postal_code: location.postal_code,
  };
}

export function liveLandmarkSelection(
  location: MerchantBusinessLocation,
): BusinessLandmark[] {
  return location.landmarks.map((landmark) => ({
    id: `live-${landmark.id}`,
    name: landmark.name,
    address: landmark.address,
    latitude: landmark.latitude,
    longitude: landmark.longitude,
    source: landmark.source,
    placeId: landmark.place_id ?? undefined,
    is_arrival_point: landmark.is_arrival_point ?? false,
    access_directions: landmark.access_directions ?? "",
  }));
}

/** Adapts a flat live address to the shared map picker's display fields. */
export function toPickerLocation(
  location: LocationChangeLocation,
): BusinessLocation {
  return {
    latitude: location.latitude,
    longitude: location.longitude,
    formattedAddress: location.address,
    city: location.city,
    province: location.province,
    barangay: location.barangay ?? "",
    streetAddress: "",
    isWithinServiceArea: true,
  };
}

export function selectedLocationProposal(
  selected: BusinessLocation,
  previous: LocationChangeLocation,
): LocationChangeLocation {
  const samePin =
    selected.latitude === previous.latitude &&
    selected.longitude === previous.longitude;
  const barangay = toOfficialBarangay(selected.barangay);
  return {
    latitude: selected.latitude,
    longitude: selected.longitude,
    address: barangay
      ? replaceAddressBarangay(selected.formattedAddress, barangay)
      : selected.formattedAddress,
    // Never carry over the previous pin's barangay when none was detected.
    barangay,
    city: selected.city,
    province: selected.province,
    postal_code: samePin ? previous.postal_code : "",
  };
}

export function buildLocationChangePayload(
  location: LocationChangeLocation,
  landmarks: BusinessLandmark[],
): Omit<SubmitLocationChangePayload, "reason"> {
  return {
    proposed_location: {
      latitude: location.latitude,
      longitude: location.longitude,
      address: location.address.trim(),
      barangay: location.barangay ?? "",
      city: location.city.trim(),
      province: location.province.trim(),
      postal_code: location.postal_code?.trim() || null,
    },
    proposed_landmarks: landmarks.map((landmark) => ({
      name: landmark.name.trim(),
      address: landmark.address.trim(),
      latitude: landmark.latitude,
      longitude: landmark.longitude,
      source: landmark.source,
      place_id: landmark.placeId || null,
      is_arrival_point: landmark.is_arrival_point ?? false,
      access_directions: landmark.is_arrival_point
        ? landmark.access_directions?.trim() || ""
        : "",
    })),
  };
}

function landmarkSignature(landmark: {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  source: string;
  place_id: string | null;
  is_arrival_point?: boolean;
  access_directions?: string;
}) {
  return JSON.stringify([
    landmark.name.trim(),
    landmark.address.trim(),
    landmark.longitude,
    landmark.latitude,
    landmark.source,
    landmark.place_id,
    landmark.is_arrival_point ?? false,
    landmark.access_directions?.trim() || "",
  ]);
}

/** Compares location drafts using the same trimming and order-independent landmark rules. */
export function locationPayloadSignature(
  payload: Omit<SubmitLocationChangePayload, "reason">,
) {
  const location = payload.proposed_location;
  return JSON.stringify([
    location.latitude,
    location.longitude,
    location.address.trim(),
    location.barangay ?? "",
    location.city.trim(),
    location.province.trim(),
    location.postal_code?.trim() || null,
    payload.proposed_landmarks.map(landmarkSignature).sort(),
  ]);
}

/** Detects effective changes without treating landmark display order as a change. */
export function locationProposalChanged(
  business: MerchantBusinessProfileResponse,
  payload: Omit<SubmitLocationChangePayload, "reason">,
) {
  return (
    locationPayloadSignature(
      buildLocationChangePayload(
        liveLocationProposal(business.location),
        liveLandmarkSelection(business.location),
      ),
    ) !== locationPayloadSignature(payload)
  );
}
