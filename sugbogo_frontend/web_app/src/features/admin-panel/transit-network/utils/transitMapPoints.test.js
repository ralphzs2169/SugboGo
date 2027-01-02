import assert from "node:assert/strict";
import test from "node:test";

import { getDirectionEndpoints, getRoutePointRole } from "./transitMapPoints.js";

test("shows each end once when two directions share their ends", () => {
  const [colon, lahug] = [{ id: 1 }, { id: 2 }];

  assert.deepEqual(
    getDirectionEndpoints([
      { origin: colon, destination: lahug },
      { origin: lahug, destination: colon },
    ]),
    [colon, lahug],
  );
  assert.deepEqual(getDirectionEndpoints([]), []);
});

test("matches saved and edited directions, and leaves other points neutral", () => {
  const saved = { originId: 1, destinationId: 2 };
  const edited = { originId: "1", destinationId: "", intermediatePointIds: ["3"] };

  assert.equal(getRoutePointRole(1, saved), "origin");
  assert.equal(getRoutePointRole(2, saved), "destination");
  assert.equal(getRoutePointRole(3, saved), "available");
  assert.equal(getRoutePointRole(3, edited), "transit-point");
  assert.equal(getRoutePointRole(4, { originId: undefined }), "available");
});
