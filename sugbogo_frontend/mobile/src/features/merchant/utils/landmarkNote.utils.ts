import type { BusinessLandmark } from "@/shared/types/BusinessLocation.types";

export const MAX_LANDMARK_NOTE_LENGTH = 1000;

/** Short prompts that start a sentence for the merchant to complete. */
export const LANDMARK_NOTE_PROMPTS = [
  { label: "What to look for", starter: "Look for " },
  { label: "Which way to walk", starter: "Walk toward " },
  { label: "What the entrance looks like", starter: "Our entrance is " },
] as const;

function isUnfinishedStarter(line: string) {
  const text = line.trim().toLowerCase();
  return LANDMARK_NOTE_PROMPTS.some(
    ({ starter }) => starter.trim().toLowerCase() === text,
  );
}

/** Adds a starter on its own line, always after what is already typed. */
export function addNoteStarter(note: string, starter: string) {
  if (note.split("\n").some((line) => line.trim() === starter.trim())) {
    return note;
  }
  const typed = note.trimEnd();
  const next = typed ? `${typed}\n${starter}` : starter;
  return next.length > MAX_LANDMARK_NOTE_LENGTH ? note : next;
}

/** Returns the note to save, without starters the merchant left unfinished. */
export function cleanLandmarkNote(note?: string | null) {
  return (note ?? "")
    .split("\n")
    .filter((line) => !isUnfinishedStarter(line))
    .join("\n")
    .trim();
}

/** Builds the note fields sent for one landmark. */
export function landmarkNotePayload(
  landmark: Pick<BusinessLandmark, "access_directions">,
) {
  const directions = cleanLandmarkNote(landmark.access_directions);
  return {
    access_directions: directions,
    // Older versions also send blank notes, so an intended blank is stated.
    clear_directions: !directions,
  };
}
