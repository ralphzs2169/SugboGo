import type { BusinessLandmark } from "@/shared/types/BusinessLocation.types";

/** Marks at most one arrival landmark while every landmark keeps its own note. */
export function selectArrivalLandmark(
  landmarks: BusinessLandmark[],
  id: string | null,
) {
  if (id !== null && !landmarks.some((landmark) => landmark.id === id)) {
    return landmarks;
  }

  return landmarks.map((landmark) => ({
    ...landmark,
    is_arrival_point: landmark.id === id,
  }));
}
