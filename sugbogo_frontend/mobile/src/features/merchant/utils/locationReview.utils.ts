import type { BusinessLandmark } from "@/shared/types/BusinessLocation.types";

import type { MerchantBusinessLandmark } from "../types/merchantBusinessProfile.types";
import type {
  LocationChangeLandmark,
  LocationChangeLocation,
} from "../types/locationChange.types";

type AddressField =
  "address" | "barangay" | "city" | "province" | "postal_code";

const ADDRESS_FIELDS: { key: AddressField; label: string }[] = [
  { key: "address", label: "Address" },
  { key: "barangay", label: "Barangay" },
  { key: "city", label: "City / Municipality" },
  { key: "province", label: "Province" },
  { key: "postal_code", label: "Postal code" },
];

type ReviewLandmark =
  MerchantBusinessLandmark | BusinessLandmark | LocationChangeLandmark;

/** Identifies the same place, whatever its note or arrival choice. */
function landmarkPlace(landmark: ReviewLandmark) {
  return JSON.stringify([
    landmark.name.trim(),
    landmark.latitude,
    landmark.longitude,
  ]);
}

function landmarkSignature(landmark: ReviewLandmark) {
  return JSON.stringify([
    landmark.name.trim(),
    landmark.address.trim(),
    landmark.latitude,
    landmark.longitude,
    landmark.source,
    landmark.is_arrival_point ?? false,
    landmark.access_directions?.trim() || "",
    "place_id" in landmark ? landmark.place_id : (landmark.placeId ?? null),
  ]);
}

/** Finds the visible address, pin, and landmark differences between two snapshots. */
export function getLocationReviewChanges(
  current: LocationChangeLocation,
  proposed: LocationChangeLocation,
  currentLandmarks: (MerchantBusinessLandmark | LocationChangeLandmark)[],
  proposedLandmarks: (BusinessLandmark | LocationChangeLandmark)[],
) {
  const addressChanges = ADDRESS_FIELDS.flatMap(({ key, label }) => {
    const previous = current[key]?.trim() ?? "";
    const requested = proposed[key]?.trim() ?? "";

    if (previous === requested) {
      return [];
    }

    return [{ label, previous, requested }];
  });

  const remaining = [...currentLandmarks];
  const unmatched: (BusinessLandmark | LocationChangeLandmark)[] = [];

  proposedLandmarks.forEach((landmark) => {
    const matchIndex = remaining.findIndex(
      (candidate) =>
        landmarkSignature(candidate) === landmarkSignature(landmark),
    );

    if (matchIndex === -1) {
      unmatched.push(landmark);
    } else {
      remaining.splice(matchIndex, 1);
    }
  });

  // The same place on both sides was edited, not removed and added again.
  const changedLandmarks: {
    previous: MerchantBusinessLandmark | LocationChangeLandmark;
    proposed: BusinessLandmark | LocationChangeLandmark;
  }[] = [];
  const addedLandmarks = unmatched.filter((proposedLandmark) => {
    const matchIndex = remaining.findIndex(
      (candidate) =>
        landmarkPlace(candidate) === landmarkPlace(proposedLandmark),
    );
    if (matchIndex === -1) return true;

    const [previous] = remaining.splice(matchIndex, 1);
    changedLandmarks.push({ previous, proposed: proposedLandmark });
    return false;
  });

  return {
    addressChanges,
    pinMoved:
      current.latitude !== proposed.latitude ||
      current.longitude !== proposed.longitude,
    addedLandmarks,
    removedLandmarks: remaining,
    changedLandmarks,
  };
}
