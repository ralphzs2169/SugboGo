import test from "node:test";
import assert from "node:assert/strict";

import {
  getLandmarkDiff,
  getLocationFieldChanges,
  hasLandmarkChanges,
  locationBaselineMatches,
} from "./locationDiff.js";

test("arrival designation and directions are visible review differences", () => {
  const previous = {
    id: 1,
    name: "Reference",
    latitude: 10.3,
    longitude: 123.9,
  };
  const proposed = {
    ...previous,
    is_arrival_point: true,
    access_directions: "Enter the lane.",
  };
  const diff = getLandmarkDiff([previous], [proposed]);
  assert.equal(diff.added.length, 0);
  assert.equal(diff.removed.length, 0);
  assert.deepEqual(diff.changed, [{ previous, proposed }]);
  assert.equal(hasLandmarkChanges(diff), true);
});

test("a changed or cleared note is one changed landmark, and an equal one is not", () => {
  const previous = { ...landmark(1, "A"), access_directions: "Take the alley." };
  for (const note of ["Take the stairs.", ""]) {
    const proposed = { ...previous, id: null, access_directions: note };
    assert.deepEqual(getLandmarkDiff([previous], [proposed]).changed, [
      { previous, proposed },
    ]);
  }
  assert.equal(
    hasLandmarkChanges(getLandmarkDiff([previous], [{ ...previous, id: null }])),
    false,
  );
});

const location = {
  id: 4,
  latitude: 10.3157,
  longitude: 123.8854,
  address: "Cebu City",
  city: "Cebu City",
  province: "Cebu",
  postal_code: "6000",
};

test("barangay-only edits are visible and stale barangay baselines are rejected", () => {
  const previous = { ...location, barangay: "Lahug" };
  const proposed = { ...previous, barangay: "Mabolo" };
  assert.deepEqual(getLocationFieldChanges(previous, proposed), [
    { field: "barangay", previous: "Lahug", proposed: "Mabolo" },
  ]);
  assert.equal(
    locationBaselineMatches(
      { location: proposed, landmarks: [] },
      { location: previous, landmarks: [] },
    ),
    false,
  );
});

function landmark(id, name) {
  return {
    id,
    name,
    address: `${name} address`,
    latitude: 10.31,
    longitude: 123.88,
    source: "google",
    place_id: `${name}-place`,
  };
}

test("baseline comparison ignores order but detects identity and every stored field", () => {
  const previous = {
    location,
    landmarks: [landmark(1, "A"), landmark(2, "B")],
  };
  const reordered = {
    location: { ...location },
    landmarks: [landmark(2, "B"), landmark(1, "A")],
  };
  assert.equal(locationBaselineMatches(reordered, previous), true);

  for (const field of [
    "id",
    "latitude",
    "longitude",
    "address",
    "city",
    "province",
    "postal_code",
  ]) {
    const changed = {
      ...reordered,
      location: { ...location, [field]: field === "id" ? 5 : "changed" },
    };
    assert.equal(locationBaselineMatches(changed, previous), false, field);
  }
  assert.equal(
    locationBaselineMatches(
      { ...reordered, landmarks: [landmark(2, "B"), landmark(1, "Renamed")] },
      previous,
    ),
    false,
  );
  assert.equal(
    locationBaselineMatches(
      { ...reordered, landmarks: [landmark(2, "B"), landmark(3, "A")] },
      previous,
    ),
    false,
  );
  assert.equal(
    locationBaselineMatches(
      { ...reordered, location: { ...location, postal_code: null } },
      previous,
    ),
    false,
  );
});

test("landmark diff is unordered and groups removed, added, and retained", () => {
  const previous = [landmark(1, "A"), landmark(2, "B")];
  const proposed = [landmark(null, "B"), landmark(null, "C")];
  const diff = getLandmarkDiff(previous, proposed);
  assert.deepEqual(
    diff.removed.map((item) => item.name),
    ["A"],
  );
  assert.deepEqual(
    diff.added.map((item) => item.name),
    ["C"],
  );
  assert.deepEqual(
    diff.retained.map((item) => item.name),
    ["B"],
  );
  assert.equal(
    getLandmarkDiff(previous, [...previous].reverse()).added.length,
    0,
  );
});

test("location diff shows only changed fields", () => {
  assert.deepEqual(
    getLocationFieldChanges(location, {
      ...location,
      address: "New address",
    }).map((change) => change.field),
    ["address"],
  );
});
