import {
  parseSavedJourney,
  savedJourneyKey,
  type SavedTripSnapshot,
} from "../savedJourney.utils";
import { toSavedTrip } from "../savedTrip.utils";
import { tripDetail } from "./savedTrip.fixture";

const save = (detail = tripDetail): SavedTripSnapshot => ({
  formatVersion: 2,
  savedAt: "2027-01-01T01:00:00.000Z",
  business: { id: 21, name: "Fixture destination" },
  origin: { ...detail.origin, label: "Saved start" },
  trip: toSavedTrip(detail),
});

describe("saved trips with transfers", () => {
  it("keeps every step after a round trip through storage", () => {
    const parsed = parseSavedJourney(JSON.stringify(save()));
    expect(parsed?.formatVersion).toBe(2);
    const { trip } = parsed as SavedTripSnapshot;
    expect(trip.ride_legs.map((ride) => ride.route_code)).toEqual([
      "04D",
      "14D",
    ]);
    expect(trip.ride_legs[0]).toMatchObject({
      heading_landmark: "JY Square",
      other_street_route_codes: ["04I"],
      boarding: { spot_name: { corner: "Start St. corner First St." } },
      get_ready_landmark: { name: "Town Church" },
    });
    expect(trip.transfers).toHaveLength(1);
    expect(trip.arrival_landmark?.access_directions).toBe(
      "Enter beside the bakery.",
    );
  });

  it("stores no request token, route line, or content from Google", () => {
    const json = JSON.stringify(save());
    expect(json).not.toMatch(/google|expiring-token|provider-note/i);
    expect(save().trip.ride_legs[0].geometry).toEqual([]);
  });

  it("saves a trip whose landmark has no directions", () => {
    const saved = save({
      ...tripDetail,
      arrival_landmark: {
        ...tripDetail.arrival_landmark!,
        access_directions: " ",
      },
    });
    expect(parseSavedJourney(JSON.stringify(saved))).not.toBeNull();
    expect(saved.trip.arrival_landmark).toBeNull();
  });

  it("replaces the same trip but keeps other trips apart", () => {
    const key = savedJourneyKey(save());
    expect(
      savedJourneyKey({ ...save(), savedAt: "2027-02-01T00:00:00Z" }),
    ).toBe(key);
    expect(
      savedJourneyKey(
        save({
          ...tripDetail,
          totals: { ...tripDetail.totals, estimated_minutes: 40 },
        }),
      ),
    ).toBe(key);
    const [first, second] = tripDetail.ride_legs;
    expect(
      savedJourneyKey(
        save({
          ...tripDetail,
          ride_legs: [{ ...first, variant_id: 10 }, second],
        }),
      ),
    ).not.toBe(key);
  });

  it("rejects a trip with a missing transfer", () => {
    const saved = save();
    expect(
      parseSavedJourney(
        JSON.stringify({ ...saved, trip: { ...saved.trip, transfers: [] } }),
      ),
    ).toBeNull();
  });
});
