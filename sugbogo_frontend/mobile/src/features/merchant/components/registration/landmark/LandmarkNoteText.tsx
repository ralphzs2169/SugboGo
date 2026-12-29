import { cleanLandmarkNote } from "@/features/merchant/utils/landmarkNote.utils";
import AppText from "@/shared/components/AppText";

type LandmarkNoteTextProps = {
  landmark: { is_arrival_point?: boolean; access_directions?: string };
};

/** Shows one landmark's directions note, or nothing when it has none. */
export default function LandmarkNoteText({ landmark }: LandmarkNoteTextProps) {
  const note = cleanLandmarkNote(landmark.access_directions);
  if (!note && !landmark.is_arrival_point) return null;

  return (
    <AppText className="mt-1 text-sm leading-5 text-text-secondary">
      {landmark.is_arrival_point ? "Jeepney arrival" : "Directions"}
      {note ? `: ${note}` : ""}
    </AppText>
  );
}
