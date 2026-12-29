import {
  MAX_LANDMARK_NOTE_LENGTH,
  addNoteStarter,
  cleanLandmarkNote,
} from "../landmarkNote.utils";

describe("landmark notes", () => {
  it("adds a starter after typed text, once, and within the limit", () => {
    expect(addNoteStarter("", "Look for ")).toBe("Look for ");
    expect(addNoteStarter("Turn left.", "Look for ")).toBe(
      "Turn left.\nLook for ",
    );
    expect(addNoteStarter("Look for ", "Look for ")).toBe("Look for ");
    const full = "a".repeat(MAX_LANDMARK_NOTE_LENGTH);
    expect(addNoteStarter(full, "Look for ")).toBe(full);
  });

  it("drops only starters that were left unfinished", () => {
    expect(cleanLandmarkNote("Look for ")).toBe("");
    expect(
      cleanLandmarkNote("Look for the church.\nWalk toward \nTurn left. "),
    ).toBe("Look for the church.\nTurn left.");
    expect(cleanLandmarkNote(undefined)).toBe("");
  });
});
