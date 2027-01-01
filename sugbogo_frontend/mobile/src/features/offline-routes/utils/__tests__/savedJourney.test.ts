import {
  needsJourneyReview,
  parseSavedJourney,
  savedJourneyKey,
} from "../savedJourney.utils";
import { snapshot } from "./savedJourney.fixture";

describe("saved journey validation", () => {
  it("preserves arrival instructions while keeping old snapshots readable", () => {
    const landmark = {
      id: 12,
      name: "Roadside reference",
      latitude: 10.3,
      longitude: 123.9,
      access_directions: "Follow the lane to the green gate.",
    };
    const saved = {
      ...snapshot,
      journey: { ...snapshot.journey, arrival_landmark: landmark },
    };
    expect(parseSavedJourney(JSON.stringify(saved))).toMatchObject({
      journey: { arrival_landmark: landmark },
    });
    expect(parseSavedJourney(JSON.stringify(snapshot))).not.toBeNull();
    expect(savedJourneyKey(saved)).toBe(savedJourneyKey(snapshot));
    expect(
      parseSavedJourney(
        JSON.stringify({
          ...saved,
          journey: {
            ...saved.journey,
            arrival_landmark: { ...landmark, access_directions: "" },
          },
        }),
      ),
    ).toBeNull();
  });
  it("preserves optional merchant context without changing the snapshot version or identity", () => {
    const saved = {
      ...snapshot,
      business: {
        ...snapshot.business,
        access_directions: "  Use the gate.\nWalk inside.  ",
      },
    };
    const parsed = parseSavedJourney(JSON.stringify(saved));
    expect(parsed?.business.access_directions).toBe(
      "Use the gate.\nWalk inside.",
    );
    expect(parsed?.formatVersion).toBe(1);
    expect(savedJourneyKey(parsed!)).toBe(savedJourneyKey(snapshot));
  });

  it.each(["", "   \n "])(
    "normalizes blank merchant context (%s)",
    (directions) => {
      const parsed = parseSavedJourney(
        JSON.stringify({
          ...snapshot,
          business: { ...snapshot.business, access_directions: directions },
        }),
      );
      expect(parsed).not.toBeNull();
      expect(parsed?.business.access_directions).toBeUndefined();
    },
  );

  it("rejects oversized merchant context", () => {
    expect(
      parseSavedJourney(
        JSON.stringify({
          ...snapshot,
          business: {
            ...snapshot.business,
            access_directions: "x".repeat(1001),
          },
        }),
      ),
    ).toBeNull();
  });
  it("round trips the selected journey and uses stable identity across repeated saves", () => {
    expect(parseSavedJourney(JSON.stringify(snapshot))).toEqual(snapshot);
    expect(
      savedJourneyKey({ ...snapshot, savedAt: "2026-10-15T01:00:00.000Z" }),
    ).toBe(savedJourneyKey(snapshot));
  });

  it.each([
    "not json",
    "null",
    JSON.stringify({ ...snapshot, formatVersion: 2 }),
    JSON.stringify({
      ...snapshot,
      origin: { ...snapshot.origin, latitude: 200 },
    }),
    JSON.stringify({
      ...snapshot,
      journey: {
        ...snapshot.journey,
        alighting_transit_point: {
          ...snapshot.journey.alighting_transit_point,
          sequence: 1,
        },
      },
    }),
  ])("rejects corrupt or incompatible data", (json) =>
    expect(parseSavedJourney(json)).toBeNull(),
  );

  it("strips unapproved fields such as tokens and does not accept oversized data", () => {
    expect(
      parseSavedJourney(
        JSON.stringify({ ...snapshot, accessToken: "private" }),
      ),
    ).not.toHaveProperty("accessToken");
    expect(parseSavedJourney(" ".repeat(1_000_001))).toBeNull();
  });

  it("marks snapshots for review at seven days without deleting them", () => {
    const start = Date.parse(snapshot.savedAt);
    expect(needsJourneyReview(snapshot.savedAt, start + 7 * 86400000 - 1)).toBe(
      false,
    );
    expect(needsJourneyReview(snapshot.savedAt, start + 7 * 86400000)).toBe(
      true,
    );
  });
});
