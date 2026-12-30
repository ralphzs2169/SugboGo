import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { createServer } from "vite";

const ROOT = "/src/features/admin-panel";
let server;

before(async () => {
  server = await createServer({
    appType: "custom",
    server: { middlewareMode: true, hmr: false },
  });
});

after(async () => {
  await server?.close();
});

async function render(path, props) {
  const { default: Component } = await server.ssrLoadModule(`${ROOT}/${path}`);
  return renderToString(React.createElement(Component, props)).replaceAll(
    "<!-- -->",
    "",
  );
}

const church = {
  id: 1,
  name: "Church",
  address: "Lahug",
  latitude: 10.3,
  longitude: 123.9,
  source: "google",
  is_arrival_point: false,
  access_directions: "Take the alley on the left.",
};
const market = {
  ...church,
  id: 2,
  name: "Market",
  is_arrival_point: true,
  access_directions: "Enter the green gate.",
};
const school = { ...church, id: 3, name: "School", access_directions: "" };

test("Business Details lists every note, arrival landmark first", async () => {
  const html = await render(
    "businesses/components/business-detail/BusinessLocationPreview.jsx",
    { location: {}, landmarks: [church, market, school], onClick() {} },
  );
  assert.ok(html.indexOf(market.access_directions) > -1);
  assert.ok(
    html.indexOf(market.access_directions) <
      html.indexOf(church.access_directions),
  );
  assert.doesNotMatch(html, /School/);

  const panel = await render(
    "businesses/components/business-detail/LandmarksPanel.jsx",
    { landmarks: [church, market, school], onLandmarkSelect() {} },
  );
  assert.match(panel, /Take the alley on the left\./);
  assert.match(panel, /Enter the green gate\./);
  assert.match(panel, /School/);
});

test("the location change review shows old and new notes together", async () => {
  const html = await render(
    "business-update-requests/components/LocationLandmarkDiff.jsx",
    {
      previous: [church, school],
      proposed: [{ ...church, id: null, access_directions: "Use the stairs." }, school],
      status: "pending",
    },
  );
  assert.match(html, /Previous/);
  assert.match(html, /Take the alley on the left\./);
  assert.match(html, /Requested/);
  assert.match(html, /Use the stairs\./);
  assert.doesNotMatch(html, /Requested to (add|remove)/);
  assert.doesNotMatch(html, /School/);
});
