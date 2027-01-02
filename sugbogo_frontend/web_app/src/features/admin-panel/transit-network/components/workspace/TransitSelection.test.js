import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import React, { act } from "react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { environmentManager } from "@tanstack/query-core";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { createServer } from "vite";
import toast from "react-hot-toast";

const { JSDOM } = createRequire(resolve("../mobile/package.json"))("jsdom");
let server;
let dom;
let root;
let container;
let client;
let Workspace;
let Layout;
let DataErrorState;
let keys;
let point;
let variants;
let excluded;
let detailFailure;
let patches;
let gates;
let deletes;
let deleteOperation;
let successes;
let reads;
let pointListing;
let publicationMode;
let publicationJobs;
let notices;
const unusedDeletion = () => ({
  can_delete: true,
  counts: {
    directions: 0, routes: 0, origin_directions: 0, destination_directions: 0,
    ordered_stops: 0,
  },
  example_limit: 5,
  examples: { routes: [], directions: [] },
});
const referencedDeletion = () => ({
  can_delete: false,
  counts: {
    directions: 2, routes: 1, origin_directions: 1, destination_directions: 1,
    ordered_stops: 2,
  },
  example_limit: 5,
  examples: {
    routes: [{ id: 1, code: "14D" }],
    directions: [{ id: 10, route_id: 1, route_code: "14D", origin: "Colon", destination: "Capitol" }],
  },
});
const base = "/src/features/admin-panel/";
const response = (data) => ({ data: { data } });
const page = (items) => ({ items, pagination: {
  page: 1, page_size: 10, total_items: items.length,
  total_pages: Math.ceil(items.length / 10), has_next: false, has_previous: false,
} });
before(async () => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost", pretendToBeVisual: true });
  // Query Core initialized before the fixture supplied a window.
  environmentManager.setIsServer(() => false);
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, Element: dom.window.Element,
    localStorage: dom.window.localStorage,
    sessionStorage: dom.window.sessionStorage,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  window.scrollTo = () => {};
  server = await createServer({
    appType: "custom",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [{
      name: "focused-transit-and-boundary-fixtures", enforce: "pre",
      load(id) {
        const path = id.replaceAll("\\", "/");
        if (path.endsWith("/shared/api/apiClient.js")) {
          return "export default { get: (...args) => globalThis.__selectionGet(...args), patch: (...args) => globalThis.__selectionPatch(...args), delete: (...args) => globalThis.__selectionDelete(...args), post: (...args) => globalThis.__selectionPost(...args) };";
        }
        if (path.endsWith("/TransitNetworkMapCanvas.jsx")) {
          return "export default function Map(props) { globalThis.__selectionMap = props; return null; }";
        }
        if (path.endsWith("/Tooltip.jsx") || path.endsWith("/GoogleMapsProvider.jsx")) return "export default ({children}) => children";
        if (path.endsWith("/sidebar/Sidebar.jsx")) return 'import React from "react"; import {Link} from "react-router-dom"; export default () => React.createElement(Link, {to:"/admin-panel/dashboard"}, "Sidebar dashboard");';
        if (path.endsWith("/NavigationHeader.jsx")) return 'import React from "react"; export default () => React.createElement("header", null, "Admin header");';
      },
    }],
  });
  ({ default: Workspace } = await server.ssrLoadModule(base + "transit-network/components/workspace/TransitNetworkWorkspace.jsx"));
  ({ transitQueryKeys: keys } = await server.ssrLoadModule(base + "transit-network/hooks/transitQueryKeys.js"));
  ({ default: Layout } = await server.ssrLoadModule(base + "pages/AdminPanelLayout.jsx"));
  ({ default: DataErrorState } = await server.ssrLoadModule("/src/shared/components/errors/DataErrorState.jsx"));
});
beforeEach(async () => {
  sessionStorage.clear();
  document.documentElement.classList.remove("dark");
  point = { id: 1, name: "Original stop", latitude: 10.3, longitude: 123.9, deletion: unusedDeletion() };
  variants = [1, 2].map((id) => ({
    id, route_code: `R${id}`, route_id: id,
    origin: point, destination: { ...point, id: 2 },
    transit_points: [{ transit_point: point }, { transit_point: { ...point, id: 2 } }],
    geometry: [],
  }));
  excluded = false;
  detailFailure = null;
  patches = [];
  gates = {};
  deletes = [];
  reads = [];
  successes = [];
  notices = [];
  pointListing = null;
  publicationMode = { enabled: false, active_revision_id: null, outstanding_job_id: null };
  publicationJobs = new Map();
  deleteOperation = async () => {};
  globalThis.__selectionGet = async (url, options = {}) => {
    reads.push({ url, options });
    if (gates[url]) return gates[url];
    if (url.endsWith("publication/")) {
      return response({ ...publicationMode });
    }
    const job = url.match(/\/publication-jobs\/(\d+)\/$/);
    if (job && publicationJobs.has(Number(job[1]))) {
      return response(structuredClone(publicationJobs.get(Number(job[1]))));
    }
    if (/\/transit-points\/\d+\/$/.test(url) && detailFailure) throw detailFailure;
    if (url.endsWith(`transit-points/${point.id}/`)) return response(structuredClone(point));
    if (url.endsWith("transit-points/1/")) return response(structuredClone(point));
    if (url.endsWith("transit-points/2/")) return response({ ...point, id: 2, name: "Second stop" });
    if (url.endsWith("transit-points/")) {
      if (pointListing) return response(pointListing(options.params));
      const listedPoint = structuredClone(point);
      delete listedPoint.deletion;
      return response(page(excluded ? [] : [listedPoint]));
    }
    if (url.endsWith("route-variants/")) return response(page(variants));
    const route = { id: 1, code: "R1", variants: [variants[0]], variant_count: 1 };
    if (url.endsWith("routes/")) return response(page([route]));
    if (url.endsWith("routes/1/")) return response(route);
    const variant = variants.find((item) => url.endsWith(`route-variants/${item.id}/`));
    if (variant) return response(variant);
    throw new Error("Unexpected request: " + url);
  };
  globalThis.__selectionPatch = async (url, data) => {
    patches.push({ url, data });
    assert.match(url, /\/transit-points\/\d+\/$/);
    point = { ...point, ...data };
    return response(point);
  };
  globalThis.__selectionDelete = async (url) => {
    deletes.push(url);
    await deleteOperation();
    excluded = true;
    return response(null);
  };
  globalThis.__selectionPost = async (url, data) => {
    assert.equal(url, "/admin/transit/transit-points/");
    point = { id: 4, ...data, deletion: unusedDeletion() };
    return response(point);
  };
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  container = document.createElement("div");
  document.body.append(container);
  const { createRoot } = await import("react-dom/client");
  root = createRoot(container, { onCaughtError() {} });
  toast.error = (message) => notices.push(message);
  toast.success = (message) => successes.push(message);
});
const originalError = toast.error;
const originalSuccess = toast.success;
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  toast.error = originalError;
  toast.success = originalSuccess;
});
after(async () => {
  environmentManager.setIsServer(() => true);
  await server.close();
  dom.window.close();
  for (const key of ["window", "document", "HTMLElement", "Element", "localStorage", "sessionStorage", "requestAnimationFrame", "cancelAnimationFrame", "IS_REACT_ACT_ENVIRONMENT", "__selectionGet", "__selectionPatch", "__selectionDelete", "__selectionPost", "__selectionMap"]) delete globalThis[key];
});
async function until(check, attempts = 100) {
  for (let i = 0; i < attempts; i += 1) {
    if (check()) return;
    await act(async () => new Promise((done) => setTimeout(done, 15)));
  }
  assert.fail("Expected UI state was not reached");
}
const button = (text) => [...container.querySelectorAll("button")].find((node) => node.textContent.trim() === text);
const inspector = () => container.querySelector("#transit-network-inspector");
async function click(node) { await act(async () => node.click()); }
async function collapseInspector() {
  await click(container.querySelector('button[aria-label="Collapse inspector"]'));
  assert.equal(inspector().getAttribute("aria-hidden"), "true");
}

async function input(node, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(node, value);
    node.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}
async function mountWorkspace(context = "transit-points", query = "") {
  await act(async () => root.render(React.createElement(QueryClientProvider, { client },
    React.createElement(MemoryRouter, { initialEntries: [`/admin-panel/transit-network?tab=${context}${query}`] }, React.createElement(Workspace)))));
}
async function open(context = "transit-points", query = "") {
  await mountWorkspace(context, query);
  await until(() => context === "transit-points" ? container.textContent.includes("Original stop") : container.textContent.includes("R1"));
  if (context === "transit-points") {
    await act(async () => globalThis.__selectionMap.onTransitPointSelect(point));
  } else {
    await click([...container.querySelectorAll("button")].find((node) => node.textContent.includes("R1")));
  }
  await until(() => button("Edit") && !button("Edit").disabled);
}
async function refresh(key) {
  await act(async () => client.invalidateQueries({ queryKey: key }));
  await act(async () => new Promise((done) => setTimeout(done, 25)));
}

function enablePublication(revision = 40) {
  publicationMode = { enabled: true, active_revision_id: revision, outstanding_job_id: null };
}

function fixtureJob(id, overrides = {}) {
  return {
    id,
    state: "pending",
    source: "admin",
    base_revision_id: 40,
    target_revision_id: null,
    changes: {
      routes: { upserted_ids: [4], deleted_ids: [] },
      points: { upserted_ids: [], deleted_ids: [] },
      directions: { upserted_ids: [], deleted_ids: [] },
    },
    completed_pairs: 0,
    total_pairs: 3,
    reused_pairs: null,
    calculated_pairs: null,
    retryable: false,
    failure: null,
    ...overrides,
  };
}

function setJob(job) {
  publicationJobs.set(job.id, job);
  publicationMode.outstanding_job_id = ["pending", "processing", "ready"].includes(job.state) ? job.id : null;
  if (job.state === "published") publicationMode.active_revision_id = job.target_revision_id;
}

function apiError(status, code) {
  return Object.assign(new Error(code), { response: { status, data: { code } } });
}

const publicationPanel = () => container.querySelector('[aria-label="Transit publication"]');
const routeCodeInput = () => inspector().querySelector('input[name="code"]');

async function enterRouteCode(code) {
  await click(button("Add Route"));
  await input(routeCodeInput(), code);
}

test("a staged route waits for publication before selecting and reading the new route", async () => {
  enablePublication();
  const writes = [];
  globalThis.__selectionPost = async (url, data, config) => {
    writes.push({ url, data, headers: config.headers });
    const job = fixtureJob(11);
    setJob(job);
    return response({ job, duplicate: false });
  };
  await open("routes");
  const routeGets = () => reads.filter(({ url }) => url.endsWith("/routes/")).length;
  const before = routeGets();
  await enterRouteCode("R4");
  await click(button("Create Route"));
  await until(() => publicationPanel().textContent.includes("Pending"));
  assert.deepEqual(writes.map(({ url, data }) => ({ url, data })), [
    { url: "/admin/transit/routes/", data: { code: "R4" } },
  ]);
  assert.equal(writes[0].headers["X-Transit-Base-Revision"], "40");
  assert.match(writes[0].headers["Idempotency-Key"], /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.equal(routeGets(), before);
  assert.equal(routeCodeInput().value, "R4");
  assert.equal(successes.length, 0);

  const persistedRoute = { id: 4, code: "R4", variant_count: 0, variants: [] };
  gates["/admin/transit/routes/4/"] = Promise.resolve(response(persistedRoute));
  setJob(fixtureJob(11, { state: "published", target_revision_id: 41, completed_pairs: 3 }));
  await until(() => button("Add First Direction") && successes.length === 1, 300);
  assert.match(publicationPanel().textContent, /Published/);
  assert.equal(inspector().querySelector("h2").textContent, "R4");
  assert.ok(routeGets() > before);
  assert.ok(reads.some(({ url }) => url.endsWith("/routes/4/")));
});

test("an uncertain submission replays its exact key and base after a workspace reload", async () => {
  enablePublication();
  const writes = [];
  globalThis.__selectionPost = async (url, data, config) => {
    writes.push({ url, data, headers: config.headers });
    if (writes.length === 1) throw apiError(503, "NETWORK_ERROR");
    const job = fixtureJob(12, { state: "published", target_revision_id: 41 });
    setJob(job);
    return response({ job, duplicate: true });
  };
  await open("routes");
  await enterRouteCode("R4");
  await click(button("Create Route"));
  await until(() => button("Check submission") && !button("Check submission").disabled);
  assert.equal(routeCodeInput().value, "R4");

  await act(async () => root.render(null));
  client.clear();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  publicationMode.active_revision_id = 41;
  await mountWorkspace("routes");
  await until(() => button("Check submission") && !button("Check submission").disabled);
  assert.equal(writes.length, 1);
  assert.equal(button("Add Route").disabled, true);
  await click(button("Check submission"));
  await until(() => publicationPanel().textContent.includes("Published"));
  assert.deepEqual(writes[1], writes[0]);
  assert.equal(writes.length, 2);
});

test("workspace entry recovers an approved seed job and ends terminal job polling", async () => {
  enablePublication();
  document.documentElement.classList.add("dark");
  setJob(fixtureJob(13, {
    source: "approved_seed", state: "processing", total_pairs: null, completed_pairs: null,
  }));
  await mountWorkspace("routes");
  await until(() => publicationPanel()?.textContent.includes("Approved seed import"));
  assert.match(publicationPanel().textContent, /Processing/);
  assert.match(publicationPanel().className, /bg-surface/);
  assert.equal(publicationPanel().querySelector("progress"), null);
  assert.doesNotMatch(publicationPanel().textContent, /0 reused|0 calculated|NaN/);
  assert.equal(button("Add Route").disabled, true);
  await click(button("Transit Points"));
  await until(() => container.textContent.includes("Original stop"));
  const addPointButtons = [...container.querySelectorAll("button")]
    .filter((item) => item.textContent.trim() === "Add Point");
  assert.equal(addPointButtons.length, 2);
  assert.ok(addPointButtons.every((item) => item.disabled));

  setJob(fixtureJob(13, { source: "approved_seed", state: "ready", completed_pairs: 3 }));
  await refresh(keys.publicationJob(13));
  assert.match(publicationPanel().textContent, /Finalizing publication/);
  setJob(fixtureJob(13, { source: "approved_seed", state: "published", target_revision_id: 41 }));
  await until(() => publicationPanel().textContent.includes("Changes are live"), 300);
  const jobGets = () => reads.filter(({ url }) => url.endsWith("/publication-jobs/13/")).length;
  const terminalReads = jobGets();
  await act(async () => new Promise((done) => setTimeout(done, 2150)));
  assert.equal(jobGets(), terminalReads);
  assert.equal(button("Add Point").disabled, false);
});

test("failed publication keeps the route draft and supports authorized retry without creating another job", async () => {
  enablePublication();
  const calls = [];
  globalThis.__selectionPost = async (url) => {
    calls.push(url);
    const job = fixtureJob(14, { state: url.endsWith("retry/") ? "processing" : "pending" });
    setJob(job);
    return response({ job, duplicate: false });
  };
  await open("routes");
  await enterRouteCode("R4");
  await click(button("Create Route"));
  await until(() => publicationPanel().textContent.includes("Pending"));
  setJob(fixtureJob(14, { state: "failed", retryable: true, failure: "Publication could not finish." }));
  await refresh(keys.publicationJob(14));
  await until(() => button("Retry publication") && !button("Retry publication").disabled);
  assert.equal(routeCodeInput().value, "R4");
  assert.match(publicationPanel().textContent, /Publication could not finish/);
  assert.equal(successes.length, 0);

  await click(button("Retry publication"));
  await until(() => publicationPanel().textContent.includes("Processing"));
  gates["/admin/transit/routes/4/"] = Promise.resolve(response({ id: 4, code: "R4", variants: [] }));
  setJob(fixtureJob(14, { state: "published", target_revision_id: 41 }));
  await refresh(keys.publicationJob(14));
  await until(() => button("Create Route") && !button("Create Route").disabled);
  await click(button("Create Route"));
  await until(() => button("Add First Direction"));
  assert.deepEqual(calls, ["/admin/transit/routes/", "/admin/transit/publication-jobs/14/retry/"]);
});

test("an ineligible retry refreshes the status and removes the retry action", async () => {
  enablePublication();
  sessionStorage.setItem("sugbogo.transit.publication.session", JSON.stringify({ jobId: 15 }));
  setJob(fixtureJob(15, { state: "failed", retryable: true }));
  globalThis.__selectionPost = async (url) => {
    assert.equal(url, "/admin/transit/publication-jobs/15/retry/");
    setJob(fixtureJob(15, { state: "failed", retryable: false }));
    throw apiError(409, "TRANSIT_RETRY_CONFLICT");
  };
  await open("routes");
  await until(() => button("Retry publication"));
  await click(button("Retry publication"));
  await until(() => !button("Retry publication"));
  assert.match(notices.at(-1), /no longer eligible/);
});

test("stale revisions and outstanding-job conflicts retain edits and require explicit resubmission", async () => {
  enablePublication();
  const writes = [];
  globalThis.__selectionPost = async (url, data, config) => {
    writes.push({ url, data, headers: config.headers });
    setJob(fixtureJob(16, { source: "approved_seed" }));
    throw apiError(409, "TRANSIT_PUBLICATION_OUTSTANDING");
  };
  await open("routes");
  await enterRouteCode("R4");
  publicationMode.active_revision_id = 41;
  await click(button("Create Route"));
  await until(() => notices.some((message) => message.includes("published network changed")));
  assert.equal(writes.length, 0);
  assert.equal(routeCodeInput().value, "R4");
  await click(button("Create Route"));
  await until(() => publicationPanel().textContent.includes("Approved seed import"));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].headers["X-Transit-Base-Revision"], "41");
  assert.match(notices.at(-1), /Another transit publication/);
  assert.equal(routeCodeInput().value, "R4");
  assert.equal(button("Create Route").disabled, true);
});

test("the workspace keeps browsing available when publication mode cannot be confirmed", async () => {
  const get = globalThis.__selectionGet;
  globalThis.__selectionGet = (url, options) => {
    if (url.endsWith("publication/")) throw apiError(503, "NETWORK_ERROR");
    return get(url, options);
  };
  await mountWorkspace("routes");
  await until(() => button("Refresh status"));
  assert.equal(button("Add Route").disabled, true);
  assert.match(publicationPanel().textContent, /Publication status is unavailable/);
  await click(button("Transit Points"));
  await until(() => container.textContent.includes("Original stop"));
});

test("staged point deletion keeps the selected record until the deletion publishes", async () => {
  enablePublication();
  const get = globalThis.__selectionGet;
  globalThis.__selectionGet = (url, options) => {
    if (excluded && url.endsWith("transit-points/1/")) throw apiError(404, "NOT_FOUND");
    return get(url, options);
  };
  const deletion = fixtureJob(17, {
    changes: { points: { upserted_ids: [], deleted_ids: [1] } },
  });
  globalThis.__selectionDelete = async (url, config) => {
    deletes.push({ url, headers: config.headers });
    setJob(deletion);
    return response({ job: deletion, duplicate: false });
  };

  await open();
  await openDelete();
  await click(dialogButton("Delete Point"));
  await until(() => dialogButton("Close and track publication"));
  assert.equal(globalThis.__selectionMap.selectedPoint.id, 1);
  assert.equal(successes.length, 0);
  assert.equal(deletes.length, 1);
  assert.equal(deletes[0].headers["X-Transit-Base-Revision"], "40");
  await click(dialogButton("Delete Point"));
  excluded = true;
  setJob({ ...deletion, state: "published", target_revision_id: 41 });
  await refresh(keys.publicationJob(17));
  await until(() => !dialog() && successes.length === 1);
  assert.equal(globalThis.__selectionMap.selectedPoint, null);
  assert.equal(deletes.length, 1);
});

test("inline stop creation waits for a published record before attaching it to the ordered direction", async () => {
  enablePublication();
  const lastStop = { ...point, id: 2, name: "Last stop option" };
  const posted = [];
  const newStop = { id: 4, name: "Published inline stop", latitude: 10.3, longitude: 123.9 };
  pointListing = () => page([point, lastStop]);
  globalThis.__selectionPost = async (url, data, config) => {
    posted.push({ url, data, headers: config.headers });
    const job = url.endsWith("transit-points/")
      ? fixtureJob(18, { changes: { points: { upserted_ids: [4], deleted_ids: [] } } })
      : fixtureJob(19, { base_revision_id: 41, changes: { directions: { upserted_ids: [9], deleted_ids: [] } } });
    setJob(job);
    return response({ job, duplicate: false });
  };

  await open("routes");
  await click(button("Add Direction"));
  await act(async () => inspector().querySelector("#variant-origin").focus());
  await click(button("Create new stop"));
  await input(inspector().querySelector('input[name="name"]'), newStop.name);
  await act(async () => globalThis.__selectionMap.onPointPositionChange({ lat: 10.3, lng: 123.9 }));
  await click(button("Save Point"));
  await until(() => publicationPanel().textContent.includes("Pending"));
  assert.equal(globalThis.__selectionMap.variantEditor.editorState.originId, "");
  assert.equal(globalThis.__selectionMap.transitPoints.some((item) => item.id === 4), false);
  assert.equal(reads.some(({ url }) => url.endsWith("/transit-points/4/")), false);

  pointListing = () => page([point, lastStop, newStop]);
  gates["/admin/transit/transit-points/4/"] = Promise.resolve(response(newStop));
  setJob({ ...publicationJobs.get(18), state: "published", target_revision_id: 41 });
  await refresh(keys.publicationJob(18));
  await until(() => button("Save Direction"));
  assert.equal(globalThis.__selectionMap.variantEditor.editorState.originId, "4");
  assert.ok(reads.some(({ url }) => url.endsWith("/transit-points/4/")));
  await act(async () => inspector().querySelector("#variant-destination").focus());
  await click(button(lastStop.name));
  await act(async () => globalThis.__selectionMap.variantEditor.addGeometryVertex({ latitude: 10.3, longitude: 123.9 }));
  await act(async () => globalThis.__selectionMap.variantEditor.addGeometryVertex({ latitude: 10.31, longitude: 123.91 }));
  await click(button("Save Direction"));
  await until(() => posted.length === 2);
  assert.equal(posted[1].headers["X-Transit-Base-Revision"], "41");
  assert.deepEqual(posted[1].data.transit_point_ids, [4, 2]);
});

test("direction reassignment and reversal submit one coherent staged direction", async () => {
  enablePublication();
  variants[0].geometry = [
    { latitude: 10.3, longitude: 123.9 },
    { latitude: 10.31, longitude: 123.91 },
  ];
  gates["/admin/transit/routes/"] = Promise.resolve(response(page([
    { id: 1, code: "R1" }, { id: 2, code: "R2" },
  ])));
  const edits = [];
  globalThis.__selectionPatch = async (url, data, config) => {
    edits.push({ url, data, headers: config.headers });
    const job = fixtureJob(20, { changes: { directions: { upserted_ids: [1], deleted_ids: [] } } });
    setJob(job);
    return response({ job, duplicate: false });
  };
  await open("routes");
  await act(async () => globalThis.__selectionMap.onVariantSelect(variants[0]));
  await click(button("Edit Direction"));
  await click(button("Reverse Direction"));
  assert.equal(globalThis.__selectionMap.variantEditor.editorState.originId, "2");
  await click([...inspector().querySelectorAll("button")].find((node) => node.textContent.includes("Undo")));
  assert.equal(globalThis.__selectionMap.variantEditor.editorState.originId, "1");
  await click(button("Reverse Direction"));
  const route = inspector().querySelector("#transit-direction-route");
  await until(() => [...route.options].some((option) => option.value === "2"));
  await act(async () => {
    route.value = "2";
    route.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await click(button("Save Changes"));
  await until(() => edits.length === 1 && publicationPanel().textContent.includes("Pending"));
  assert.equal(edits[0].url, "/admin/transit/route-variants/1/");
  assert.equal(edits[0].data.route_id, 2);
  assert.deepEqual(edits[0].data.transit_point_ids, [2, 1]);
  assert.deepEqual(edits[0].data.geometry, variants[0].geometry.toReversed());
  assert.equal(globalThis.__selectionMap.routeVariants[0].route_id, 1);
});

test("the route map shows only the ends of the selection until a direction is edited", async () => {
  const mapPoints = () => globalThis.__selectionMap.transitPoints.map(({ id }) => id);
  const unrelated = { ...point, id: 9, name: "Unrelated stop" };
  pointListing = () => page([point, { ...point, id: 2 }, unrelated]);
  variants[0].destination = { ...point, id: 3 };

  await mountWorkspace("routes");
  await until(() => container.textContent.includes("R1"));
  assert.deepEqual(mapPoints(), []);

  await click([...container.querySelectorAll("button")].find((node) => node.textContent.includes("R1")));
  await until(() => mapPoints().length > 0);
  assert.deepEqual(mapPoints(), [1, 3]);

  await act(async () => globalThis.__selectionMap.onVariantSelect(variants[0]));
  assert.deepEqual(mapPoints(), [1, 3]);

  await click(button("Add Direction") ?? button("Edit Direction") ?? button("Edit"));
  await until(() => globalThis.__selectionMap.mode !== "browse");
  await until(() => mapPoints().includes(9));
  assert.deepEqual(mapPoints(), [1, 2, 9]);
});

test("adding or editing a route opens the collapsed inspector", async () => {
  await open("routes");
  const navigation = container.querySelector('[aria-label="Transit Network sections"]');
  assert.deepEqual(
    [...navigation.querySelectorAll("button")].map((tab) => tab.textContent.trim()),
    ["Routes", "Transit Points"],
  );
  await collapseInspector();
  await click(button("Edit"));
  assert.equal(inspector().getAttribute("aria-hidden"), "false");
  assert.equal(inspector().querySelector('input[name="code"]').value, "R1");
  await click(button("Cancel"));

  await collapseInspector();
  await click(button("Add Route"));
  assert.equal(inspector().getAttribute("aria-hidden"), "false");
  assert.equal(inspector().querySelector('input[name="code"]').value, "");
  assert.equal(button("Add Route"), undefined);
  await click(button("Cancel"));
  assert.ok(button("Add Route"));
});

test("saving a new route leads to its first direction with stop selection and save guidance", async () => {
  const lastStop = { ...point, id: 2, name: "Last stop option" };
  pointListing = () => page([point, lastStop]);
  const route = { id: 4, code: "R4", variant_count: 0, variants: [] };
  const posts = [];
  globalThis.__selectionPost = async (url, data) => {
    posts.push({ url, data });
    return response(route);
  };
  gates["/admin/transit/routes/4/"] = Promise.resolve(response(route));
  await open("routes");

  await click(button("Add Route"));
  await input(inspector().querySelector('input[name="code"]'), route.code);
  await click(button("Create Route"));
  await until(() => button("Add First Direction"));
  assert.equal(inspector().querySelector("h2").textContent, route.code);
  assert.match(inspector().textContent, /Next, add the starting stop/);
  assert.equal(globalThis.__selectionMap.mode, "browse");

  await click(button("Add First Direction"));
  assert.equal(globalThis.__selectionMap.mode, "create-variant-adjust");
  assert.equal(globalThis.__selectionMap.variantEditor.editorState.routeId, "4");
  assert.match(container.textContent, /Choose the starting and last stops in the inspector/);
  assert.match(
    button("Save Direction").parentElement.parentElement.textContent,
    /Choose a starting stop/,
  );

  await act(async () => inspector().querySelector("#variant-origin").focus());
  await click(button(point.name));
  assert.match(
    button("Save Direction").parentElement.parentElement.textContent,
    /Choose a last stop/,
  );
  await click(button("Save Direction"));
  const errors = [...inspector().querySelectorAll('[role="alert"]')];
  assert.ok(errors.some((error) => error.textContent === "Choose a last stop."));
  assert.ok(errors.some((error) => error.textContent === "Add at least two drawing points to the route path."));
  assert.deepEqual(posts, [{ url: "/admin/transit/routes/", data: { code: "R4" } }]);

  await act(async () => inspector().querySelector("#variant-destination").focus());
  await click(button(lastStop.name));
  assert.match(
    button("Save Direction").parentElement.parentElement.textContent,
    /Add at least two drawing points/,
  );
  await click(button("Draw Route"));
  assert.equal(globalThis.__selectionMap.mode, "create-variant-draw");
  await click(button("Add stop along the way"));
  assert.equal(globalThis.__selectionMap.variantEditor.isSelectingTransitPoint, true);
  await click(button("Draw Route"));
  assert.equal(globalThis.__selectionMap.variantEditor.isSelectingTransitPoint, false);
  assert.equal(globalThis.__selectionMap.mode, "create-variant-draw");
  await click(button("Stop Drawing"));
  assert.equal(globalThis.__selectionMap.mode, "create-variant-adjust");
  assert.equal(globalThis.__selectionMap.variantEditor.editorState.originId, "1");
  assert.equal(globalThis.__selectionMap.variantEditor.editorState.destinationId, "2");
});

test("intermediate picker adds several stops in order before Done", async () => {
  const lastStop = { ...point, id: 2, name: "Last stop option" };
  const market = { ...point, id: 3, name: "Market stop" };
  const church = { ...point, id: 4, name: "Church stop" };
  const mapStop = { ...point, id: 5, name: "Map stop" };
  pointListing = () => page([point, lastStop, market, church, mapStop]);
  const picker = () => inspector().querySelector("#route-transit-point-search");
  const options = () => [
    ...inspector().querySelectorAll("#route-transit-point-search-options button"),
  ];
  const orderedNames = () => [
    ...inspector().querySelectorAll("ol > li p:first-child"),
  ].map((name) => name.textContent);

  await open("routes");
  await click(button("Add Direction"));
  await until(() => inspector().querySelector("#variant-origin"));
  const origin = inspector().querySelector("#variant-origin");
  const destination = inspector().querySelector("#variant-destination");
  await act(async () => origin.focus());
  await click(button(point.name));
  assert.equal(origin.getAttribute("aria-expanded"), "false");
  await act(async () => destination.focus());
  assert.equal(button(point.name), undefined);
  await click(button(lastStop.name));
  assert.equal(destination.getAttribute("aria-expanded"), "false");

  await click(button("Add stop along the way"));
  assert.deepEqual(
    options().map((option) => option.textContent),
    [market.name, church.name, mapStop.name],
  );
  const marketOption = button(market.name);
  await act(async () => {
    marketOption.focus();
    marketOption.click();
    marketOption.click();
  });
  assert.deepEqual(orderedNames(), [point.name, market.name, lastStop.name]);
  assert.equal(document.activeElement, picker());
  assert.equal(button(market.name), undefined);
  await act(async () => {
    globalThis.__selectionMap.onTransitPointSelect(point);
    globalThis.__selectionMap.onTransitPointSelect(market);
  });
  assert.ok(picker());
  assert.deepEqual(orderedNames(), [point.name, market.name, lastStop.name]);

  await click(button(church.name));
  assert.ok(picker());
  assert.deepEqual(
    orderedNames(),
    [point.name, market.name, church.name, lastStop.name],
  );
  await click(button("Done"));
  assert.equal(picker(), null);
  assert.deepEqual(
    globalThis.__selectionMap.variantEditor.editorState.intermediatePointIds,
    ["3", "4"],
  );

  await click(inspector().querySelector('[aria-label="Move Church stop earlier"]'));
  assert.deepEqual(
    orderedNames(),
    [point.name, church.name, market.name, lastStop.name],
  );
  await click(inspector().querySelector('[aria-label="Remove Market stop from route"]'));
  assert.deepEqual(orderedNames(), [point.name, church.name, lastStop.name]);

  await click(button("Add stop along the way"));
  await act(async () => globalThis.__selectionMap.onTransitPointSelect(mapStop));
  assert.equal(picker(), null);
  assert.deepEqual(
    orderedNames(),
    [point.name, church.name, mapStop.name, lastStop.name],
  );
});

test("toolbar and empty-state point Add open the inspector and protect the draft", async () => {
  await open();
  excluded = true;
  await refresh(keys.transitPoints());
  await until(() => button("Add First Point"));

  await collapseInspector();
  await click(button("Add Point"));
  assert.equal(inspector().getAttribute("aria-hidden"), "false");
  assert.equal(button("Add First Point"), undefined);
  await click(button("Cancel"));

  await collapseInspector();
  await click(button("Add First Point"));
  assert.equal(inspector().getAttribute("aria-hidden"), "false");
  const field = inspector().querySelector('input[name="name"]');
  await input(field, "First stop");
  await act(async () => globalThis.__selectionMap.onPointPositionChange({ lat: 10.3, lng: 123.9 }));
  assert.equal(button("Add Point"), undefined);
  assert.equal(button("Add First Point"), undefined);

  await click(button("Routes"));
  assert.ok(button("Discard Changes"));
  await click(button("Keep Editing"));
  assert.equal(field.value, "First stop");
  assert.deepEqual(globalThis.__selectionMap.pointDraftPosition, { lat: 10.3, lng: 123.9 });

  excluded = false;
  await click(button("Save Point"));
  await until(() => globalThis.__selectionMap.selectedPoint?.name === "First stop");
  assert.equal(globalThis.__selectionMap.selectedPoint.latitude, 10.3);
  assert.equal(globalThis.__selectionMap.selectedPoint.longitude, 123.9);
});

test("switching tabs restores independent searches, pages, and selected records", async () => {
  const route = { id: 1, code: "R1", variant_count: 1 };
  const destination = { ...point, id: 2, name: "Last stop" };
  const routeVariant = { ...variants[0], destination };
  function resultPage(items, pageNumber) {
    return {
      items,
      pagination: {
        ...page(items).pagination,
        page: pageNumber,
        total_items: 30,
        total_pages: 3,
        has_next: pageNumber < 3,
        has_previous: pageNumber > 1,
      },
    };
  }
  const get = globalThis.__selectionGet;
  globalThis.__selectionGet = async (url, options = {}) => {
    if (url === "/admin/transit/routes/") {
      reads.push({ url, options });
      return response(resultPage([route], options.params.page));
    }
    return get(url, options);
  };
  gates["/admin/transit/routes/1/"] = Promise.resolve(response({
    ...route,
    variants: [routeVariant],
  }));
  pointListing = (params) => params.page_size === 10
    ? resultPage([point], params.page)
    : page([point]);

  const routeSearch = () => container.querySelector('[aria-label="Search jeepney routes"]');
  const pointSearch = () => container.querySelector('[aria-label="Search Transit Points"]');
  const currentPage = () => container.querySelector('[aria-current="page"]')?.textContent;
  const nextPage = () => container.querySelector('[aria-label="Next page"]');
  const lastListRead = (suffix) => reads.filter(
    ({ url, options }) => url.endsWith(suffix) && options.params?.page_size === 10,
  ).at(-1)?.options.params;

  await open("routes");
  await input(routeSearch(), "R1");
  await until(() => lastListRead("/routes/")?.search === "R1");
  await click(nextPage());
  await until(() => lastListRead("/routes/")?.page === 2);
  await click(button("Original stop → Last stop"));
  await click(button("Transit Points"));
  await until(() => nextPage() && !nextPage().disabled);
  assert.equal(globalThis.__selectionMap.selectedVariantId, undefined);
  await input(pointSearch(), "Original");
  await until(() => lastListRead("/transit-points/")?.search === "Original");
  await click(nextPage());
  await click(nextPage());
  await until(() => lastListRead("/transit-points/")?.page === 3);
  await act(async () => globalThis.__selectionMap.onTransitPointSelect(point));
  await until(() => button("Edit") && !button("Edit").disabled);

  await click(button("Routes"));
  assert.equal(routeSearch().value, "R1");
  assert.equal(currentPage(), "2");
  assert.ok(button("Original stop → Last stop"));
  assert.ok(button("Edit Direction"));
  assert.equal(globalThis.__selectionMap.selectedVariantId, routeVariant.id);
  assert.equal(globalThis.__selectionMap.selectedPoint, null);
  assert.equal(globalThis.__selectionMap.focusRequest, null);

  await click(button("Transit Points"));
  assert.equal(pointSearch().value, "Original");
  assert.equal(currentPage(), "3");
  assert.equal(globalThis.__selectionMap.selectedPoint.id, point.id);
  assert.equal(globalThis.__selectionMap.focusRequest, null);

  await input(pointSearch(), "stop");
  await click(button("Routes"));
  await click(button("Transit Points"));
  await until(() => lastListRead("/transit-points/")?.search === "stop");
  assert.equal(pointSearch().value, "stop");
  assert.equal(currentPage(), "1");
  assert.equal(lastListRead("/transit-points/").page, 1);

  await until(() => button("Edit") && !button("Edit").disabled);
  await click(button("Edit"));
  const draft = inspector().querySelector('input[name="name"]');
  await input(draft, "Unsaved point name");
  await click(button("Routes"));
  await click(button("Keep Editing"));
  assert.equal(pointSearch().value, "stop");
  assert.equal(draft.value, "Unsaved point name");
  await click(button("Routes"));
  await click(button("Discard Changes"));
  assert.ok(button("Edit Direction"));
  await click(button("Transit Points"));
  assert.equal(pointSearch().value, "stop");
  assert.match(inspector().textContent, /Original stop/);
  assert.equal(inspector().querySelector('input[name="name"]'), null);
});

test("returning to an unavailable route or direction hides the stale selection", async () => {
  const route = { id: 1, code: "R1", variant_count: 0, variants: [] };
  await open("routes");
  await act(async () => globalThis.__selectionMap.onVariantSelect(variants[0]));
  assert.ok(button("Edit Direction"));
  await click(button("Transit Points"));
  gates["/admin/transit/routes/1/"] = Promise.resolve(response(route));
  await click(button("Routes"));
  await until(() => button("Add First Direction"));
  assert.equal(button("Edit Direction"), undefined);
  assert.equal(globalThis.__selectionMap.selectedVariantId, undefined);

  await click(button("Transit Points"));
  const get = globalThis.__selectionGet;
  globalThis.__selectionGet = async (url, options) => {
    if (url === "/admin/transit/routes/1/") {
      throw { response: { status: 404 } };
    }
    return get(url, options);
  };
  await click(button("Routes"));
  await until(() => inspector().textContent.includes("The selected route is no longer available."));
  assert.equal(button("Edit"), undefined);
  assert.deepEqual(globalThis.__selectionMap.routeVariants, []);
  assert.ok(button("Try Again"));
});

test("point list refetch reconciles the inspector, map and off-page selection", async () => {
  await open();
  point = { ...point, name: "Refreshed stop", latitude: 10.4 };
  await refresh(keys.transitPoints());
  assert.match(inspector().textContent, /Refreshed stop/);
  assert.match(inspector().textContent, /10\.400000/);
  assert.equal(globalThis.__selectionMap.selectedPoint.name, "Refreshed stop");
  assert.equal(globalThis.__selectionMap.transitPoints[0].name, "Refreshed stop");
  excluded = true;
  await refresh(keys.transitPointList({ page: 1, page_size: 10 }));
  await refresh(keys.transitPoints());
  assert.match(inspector().textContent, /Refreshed stop/);
  assert.equal(button("Edit").disabled, false);
  assert.equal(globalThis.__selectionMap.selectedPoint.id, point.id);
  assert.equal(globalThis.__selectionMap.selectedPointOutsideResults, true);
  assert.deepEqual(globalThis.__selectionMap.transitPoints, []);
  assert.match(container.textContent, /The selected map marker is outside the current results/);
});

test("temporary errors retain selections while a detail 404 removes actionable records", async () => {
  await open();
  detailFailure = { response: { status: 503 } };
  await refresh(keys.transitPointDetail(1));
  assert.match(inspector().textContent, /Original stop/);
  assert.equal(button("Edit").disabled, true);
  detailFailure = { response: { status: 404 } };
  await refresh(keys.transitPointDetail(1));
  assert.equal(button("Edit"), undefined);
  assert.equal(globalThis.__selectionMap.selectedPoint, null);
  assert.deepEqual(globalThis.__selectionMap.transitPoints, []);
  detailFailure = null;
  await click(button("Try Again"));
  await until(() => button("Edit") && !button("Edit").disabled);

  await click(button("Routes"));
  excluded = true;
  detailFailure = { response: { status: 404 } };
  await act(async () => client.invalidateQueries({ queryKey: keys.transitPoints() }));
  await click(button("Transit Points"));
  await until(() => container.textContent.includes("Selected record is no longer available"));
  assert.equal(globalThis.__selectionMap.selectedPoint, null);
  assert.equal(globalThis.__selectionMap.selectedPointOutsideResults, false);
});

test("dirty point values survive refresh and removal, preserve guard, and cancel to current data", async () => {
  await open();
  await collapseInspector();
  await click(button("Edit"));
  assert.equal(inspector().getAttribute("aria-hidden"), "false");
  assert.equal(button("Delete Point"), undefined);
  const field = container.querySelector('input[name="name"]');
  await input(field, "My draft");
  point = { ...point, name: "Other administrator", latitude: 10.5 };
  await refresh(keys.transitPoints());
  assert.equal(field.value, "My draft");
  assert.equal(container.querySelector('input[name="latitude"]').value, "10.300000");
  assert.match(container.textContent, /Server data changed/);
  // The original baseline still considers this an unsaved draft.
  const navigation = new window.CustomEvent("admin-navigation-request", { cancelable: true, detail: { destination: "/admin-panel/dashboard" } });
  await act(async () => window.dispatchEvent(navigation));
  assert.equal(navigation.defaultPrevented, true);
  await click([...document.querySelectorAll("button")].find((node) => node.textContent.includes("Keep Editing")));
  detailFailure = { response: { status: 404 } };
  await refresh(keys.transitPointDetail(1));
  assert.equal(field.value, "My draft");
  assert.equal(button("Save Changes").disabled, true);
  detailFailure = null;
  await click(button("Try Again"));
  await until(() => !button("Save Changes").disabled);
  await click(button("Cancel"));
  assert.match(inspector().textContent, /Other administrator/);
});

test("local point save updates browsing selection and map", async () => {
  await open();
  await click(button("Edit"));
  await input(container.querySelector('input[name="name"]'), "Saved stop");
  await act(async () => container.querySelector("#transit-network-inspector form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
  await until(() => button("Edit"));
  assert.match(inspector().textContent, /Saved stop/);
  assert.equal(globalThis.__selectionMap.selectedPoint.name, "Saved stop");
  assert.equal(patches.length, 1);
});

test("late detail response cannot restore a previous point selection", async () => {
  await open();
  let release;
  gates['/admin/transit/transit-points/1/'] = new Promise((done) => { release = done; });
  await act(async () => { void client.invalidateQueries({ queryKey: keys.transitPointDetail(1) }); });
  await act(async () => globalThis.__selectionMap.onTransitPointSelect({ ...point, id: 2, name: "Second stop" }));
  await until(() => inspector().textContent.includes("Second stop"));
  await act(async () => release(response({ ...point, name: "Late obsolete stop" })));
  assert.match(inspector().textContent, /Second stop/);
  assert.doesNotMatch(inspector().textContent, /Late obsolete/);
});

const dialog = () => container.querySelector('[role="dialog"]');
const dialogButton = (label) => [...dialog().querySelectorAll("button")].find(
  (node) => node.textContent.trim() === label || node.getAttribute("aria-label") === label,
);
async function openDelete() {
  await click(button("Delete Point"));
  await until(() => dialog() && !dialog().textContent.includes("Checking current"));
}

// Exercise the real workspace and deletion dialogs with a mutable API inventory.
function mockRouteDeletionInventory() {
  let routeExists = true;
  const get = globalThis.__selectionGet;
  globalThis.__selectionGet = async (url, options) => {
    const directions = variants.filter((variant) => variant.route_id === 1);
    const route = {
      id: 1,
      code: "R1",
      variants: directions,
      variant_count: directions.length,
      deletion: {
        can_delete: directions.length === 0,
        variant_count: directions.length,
        reason: directions.length
          ? "Delete all directions from this route before deleting the route."
          : null,
      },
    };
    if (url.endsWith("routes/")) return response(page(routeExists ? [route] : []));
    if (url.endsWith("routes/1/") && routeExists) return response(route);
    if (url.endsWith("route-variants/1/") && directions.length) {
      return response({
        ...directions[0],
        deletion: { can_delete: true, reason: null, membership_count: 2 },
      });
    }
    return get(url, options);
  };
  deleteOperation = async () => {
    if (deletes.at(-1).endsWith("route-variants/1/")) {
      variants = variants.filter((variant) => variant.id !== 1);
    }
    if (deletes.at(-1).endsWith("routes/1/")) {
      routeExists = false;
    }
  };
}

test("route deletion confirmation blocks a route with saved directions", async () => {
  mockRouteDeletionInventory();
  await open("routes");
  await click(button("Delete Route"));
  await until(() => dialog()?.textContent.includes("Saved directions remaining: 1"));

  assert.match(dialog().textContent, /Delete all directions/);
  assert.equal(dialogButton("Delete Route").disabled, true);
  await click(dialogButton("Delete Route"));
  assert.deepEqual(deletes, []);
});

test("direction deletion confirmation shows the graph rejection from a fresh server check", async () => {
  mockRouteDeletionInventory();
  const graphRejection = "This direction is required by the enabled transfer graph.";
  deleteOperation = async () => {
    throw {
      response: {
        status: 400,
        data: {
          message: graphRejection,
          errors: {
            deletion: { can_delete: false, reason: graphRejection, membership_count: 2 },
          },
        },
      },
    };
  };
  await open("routes");
  await act(async () => globalThis.__selectionMap.onVariantSelect(variants[0]));
  await until(() => button("Delete Direction"));
  await click(button("Delete Direction"));
  await until(() => dialog() && !dialogButton("Delete Direction").disabled);

  await click(dialogButton("Delete Direction"));
  await until(() => dialog()?.textContent.includes(graphRejection));
  assert.equal(dialogButton("Delete Direction").disabled, true);
  assert.match(inspector().textContent, /Edit Direction/);
  assert.deepEqual(deletes, ["/admin/transit/route-variants/1/"]);
});

test("direction and route deletion clear selections and refresh the affected map and lists", async () => {
  mockRouteDeletionInventory();
  client.setQueryData(keys.variantReferences(), variants);
  await open("routes");
  await act(async () => globalThis.__selectionMap.onVariantSelect(variants[0]));
  await until(() => button("Delete Direction"));
  await click(button("Delete Direction"));
  await until(() => dialog() && !dialogButton("Delete Direction").disabled);

  assert.equal(globalThis.__selectionMap.selectedVariantId, 1);
  assert.match(dialog().textContent, /2 ordered stop assignments/);
  assert.match(dialog().textContent, /transit points stay/);
  await click(dialogButton("Delete Direction"));
  await until(() => !dialog() && button("Add First Direction"));
  assert.equal(client.getQueryData(keys.variantDetail(1)), undefined);
  assert.equal(client.getQueryState(keys.variantReferences()).isInvalidated, true);
  assert.equal(globalThis.__selectionMap.selectedVariantId, undefined);
  assert.deepEqual(globalThis.__selectionMap.routeVariants, []);

  await click(button("Delete Route"));
  await until(() => dialog() && !dialogButton("Delete Route").disabled);
  await click(dialogButton("Delete Route"));
  await until(() => !dialog() && inspector().textContent.includes("Select a route"));
  assert.equal(client.getQueryData(keys.routeDetail(1)), undefined);
  assert.deepEqual(deletes, [
    "/admin/transit/route-variants/1/",
    "/admin/transit/routes/1/",
  ]);
});

test("unused point deletion cancels safely and fetches fresh persisted eligibility on every open", async () => {
  await open();
  assert.equal(button("Delete Point").disabled, false);
  const before = reads.filter((read) => read.url.endsWith("transit-points/1/")).length;
  await openDelete();
  assert.match(dialog().textContent, /Original stop/);
  assert.match(dialog().textContent, /permanent and cannot be undone/);
  assert.equal(dialogButton("Delete Point").disabled, false);
  await click(dialogButton("Cancel"));
  assert.equal(dialog(), null);
  assert.deepEqual(deletes, []);
  assert.equal(globalThis.__selectionMap.selectedPoint.id, 1);
  point = { ...point, name: "Persisted stop", deletion: referencedDeletion() };
  await openDelete();
  assert.match(dialog().textContent, /Persisted stop/);
  assert.equal(dialogButton("Delete Point").disabled, true);
  assert.ok(reads.filter((read) => read.url.endsWith("transit-points/1/")).length >= before + 2);
});

test("referenced point shows backend counts and examples and cannot submit deletion", async () => {
  point.deletion = referencedDeletion();
  await open();
  await openDelete();
  assert.match(dialog().textContent, /2 directions across 1 routes/);
  assert.match(dialog().textContent, /1 origins, 1 destinations, 2 ordered stops/);
  assert.match(dialog().textContent, /14D · Direction #10: Colon → Capitol/);
  assert.match(dialog().textContent, /Update the affected directions/);
  assert.equal(dialogButton("Delete Point").disabled, true);
  await click(dialogButton("Delete Point"));
  assert.deepEqual(deletes, []);
});

test("eligibility loading and request failure fail closed and Retry fetches current details", async () => {
  await open();
  let reject;
  const url = "/admin/transit/transit-points/1/";
  gates[url] = new Promise((_, fail) => { reject = fail; });
  await click(button("Delete Point"));
  assert.match(dialog().textContent, /Checking current deletion eligibility/);
  assert.equal(dialogButton("Delete Point").disabled, true);
  await act(async () => reject({ response: { status: 503, data: { message: "Temporarily unavailable" } } }));
  await until(() => dialog().textContent.includes("Unable to verify"));
  assert.match(dialog().textContent, /Temporarily unavailable/);
  assert.equal(dialogButton("Delete Point").disabled, true);
  delete gates[url];
  await click(dialogButton("Retry"));
  await until(() => !dialogButton("Delete Point").disabled);
  assert.deepEqual(deletes, []);
});

test("pending deletion prevents duplicate writes and every dismissal path until API success", async () => {
  await open();
  await openDelete();
  let release;
  deleteOperation = () => new Promise((done) => { release = done; });
  const confirm = dialogButton("Delete Point");
  await act(async () => { confirm.click(); confirm.click(); confirm.click(); });
  assert.deepEqual(deletes, ["/admin/transit/transit-points/1/"]);
  assert.deepEqual(successes, []);
  assert.equal(dialogButton("Cancel").disabled, true);
  assert.equal(dialogButton("Close modal").disabled, true);
  await act(async () => {
    dialog().dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    dialog().parentElement.click();
    dialogButton("Close modal").click();
    dialogButton("Cancel").click();
  });
  assert.ok(dialog());
  assert.equal(globalThis.__selectionMap.selectedPoint.id, 1);
  await act(async () => release());
  await until(() => !dialog());
  assert.deepEqual(successes, ["Transit Point deleted successfully."]);
  assert.match(inspector().textContent, /Select a Transit Point/);
});

test("failed deletion retains selection and server dependency rejection overrides earlier eligibility", async () => {
  await open();
  await openDelete();
  deleteOperation = async () => { throw { response: { status: 503, data: { message: "Delete unavailable" } } }; };
  await click(dialogButton("Delete Point"));
  await until(() => dialog().textContent.includes("Delete unavailable"));
  assert.equal(globalThis.__selectionMap.selectedPoint.id, 1);
  assert.match(inspector().textContent, /Original stop/);
  assert.equal(dialogButton("Cancel").disabled, false);
  deleteOperation = async () => { throw { response: { status: 400, data: {
    message: "References were added. Reassign them before deleting.",
    code: "VALIDATION_ERROR", errors: { deletion: referencedDeletion() },
  } } }; };
  await click(dialogButton("Delete Point"));
  await until(() => dialog().textContent.includes("References were added"));
  assert.equal(dialogButton("Delete Point").disabled, true);
  assert.match(dialog().textContent, /14D · Direction #10: Colon → Capitol/);
  assert.equal(globalThis.__selectionMap.selectedPoint.id, 1);
  assert.ok(client.getQueryData(keys.transitPointDetail(1)));
  assert.deepEqual(successes, []);
  await click(dialogButton("Cancel"));
  assert.equal(globalThis.__selectionMap.selectedPoint.id, 1);
});

test("successful deletion prunes point caches and markers without restoring late list responses", async () => {
  await open();
  await openDelete();
  const other = { ...point, id: 2, name: "Another stop" };
  client.setQueryData(keys.transitPointReferences(), [point, other]);
  const otherList = keys.transitPointList({ page: 1, page_size: 10, search: "stop" });
  client.setQueryData(otherList, page([point, other]));
  client.setQueryData(keys.routeList({}), page([]));
  client.setQueryData(keys.variantList({}), page([]));
  let release;
  gates["/admin/transit/transit-points/"] = new Promise((done) => { release = done; });
  await act(async () => { void client.invalidateQueries({ queryKey: keys.transitPointList({ page: 1, page_size: 10 }) }); });
  await click(dialogButton("Delete Point"));
  await until(() => !dialog());
  delete gates["/admin/transit/transit-points/"];
  await act(async () => release(response(page([point]))));
  assert.equal(globalThis.__selectionMap.selectedPoint, null);
  assert.equal(globalThis.__selectionMap.focusRequest, null);
  assert.deepEqual(globalThis.__selectionMap.transitPoints, []);
  assert.equal(client.getQueryData(keys.transitPointDetail(1)), undefined);
  assert.deepEqual(client.getQueryData(keys.transitPointReferences()).map((item) => item.id), [2]);
  assert.deepEqual(client.getQueryData(otherList).items.map((item) => item.id), [2]);
  assert.equal(client.getQueryState(keys.routeList({})).isInvalidated, true);
  assert.equal(client.getQueryState(keys.variantList({})).isInvalidated, true);
});

test("deleting the final record on a later page moves to the remaining valid page", async () => {
  pointListing = (params) => ({
    items: params.page === 2 ? (excluded ? [] : [point]) : Array.from(
      { length: 10 },
      (_, index) => ({ ...point, id: index + 2, name: `Remaining ${index}` }),
    ),
    pagination: {
      page: params.page, page_size: 10, total_items: excluded ? 10 : 11,
      total_pages: excluded ? 1 : 2, has_next: params.page === 1 && !excluded,
    },
  });
  await open("transit-points", "&page=2");
  await openDelete();
  await click(dialogButton("Delete Point"));
  await until(() => !dialog() && container.textContent.includes("Remaining 0"));
  assert.equal(globalThis.__selectionMap.selectedPoint, null);
  assert.equal(globalThis.__selectionMap.transitPoints.length, 10);
  assert.equal(reads.filter((read) => read.url.endsWith("transit-points/")).at(-1).options.params.page, 1);
});

test("the direction inspector shows ordered stops and keeps editing explicit", async () => {
  const firstStop = { ...point, name: "Starting landmark" };
  const lastStop = { ...point, id: 2, name: "Ending landmark" };
  const intermediateStops = ["Zeta stop", "Alpha stop", "Market stop"].map(
    (name, index) => ({ ...point, id: index + 3, name }),
  );
  const stops = [firstStop, ...intermediateStops, lastStop];
  const outbound = {
    ...variants[0],
    origin: firstStop,
    destination: lastStop,
    transit_points: stops.map((stop, index) => ({
      sequence: index + 1,
      transit_point: stop,
    })),
  };
  const inbound = {
    ...variants[1],
    route_id: outbound.route_id,
    origin: lastStop,
    destination: firstStop,
    transit_points: [
      { sequence: 1, transit_point: lastStop },
      { sequence: 2, transit_point: firstStop },
    ],
  };
  gates["/admin/transit/routes/1/"] = Promise.resolve(response({
    id: outbound.route_id,
    code: outbound.route_code,
    variants: [outbound, inbound],
    variant_count: 2,
  }));
  const stopRows = () => [
    ...inspector().querySelectorAll('ol[aria-labelledby="direction-stop-order"] > li'),
  ];

  await open("routes");
  await click(button("Starting landmark → Ending landmark"));
  assert.deepEqual(
    stopRows().map((row) => row.firstElementChild.textContent),
    stops.map((stop) => stop.name),
  );
  assert.match(stopRows()[0].textContent, /Starting stop/);
  assert.match(stopRows().at(-1).textContent, /Last stop/);
  await click(stopRows()[1]);
  assert.equal(globalThis.__selectionMap.mode, "browse");
  assert.equal(inspector().querySelector("ol button"), null);

  await click(button("Ending landmark → Starting landmark"));
  assert.deepEqual(
    stopRows().map((row) => row.firstElementChild.textContent),
    [lastStop.name, firstStop.name],
  );
  assert.match(stopRows()[0].textContent, /Starting stop/);
  assert.match(stopRows()[1].textContent, /Last stop/);

  await click(button("Edit Direction"));
  assert.equal(globalThis.__selectionMap.mode, "edit-variant-adjust");
  assert.equal(globalThis.__selectionMap.variantEditor.editorState.originId, "2");
  assert.equal(globalThis.__selectionMap.variantEditor.editorState.destinationId, "1");
});

test("deletion removes a recently created route point from fallback markers and selectors", async () => {
  await open("routes");
  await click(button("Add Direction"));
  assert.equal(button("Delete Point"), undefined);
  const origin = inspector().querySelector('[role="combobox"]');
  await act(async () => origin.focus());
  await click(button("Create new stop"));
  assert.equal(button("Delete Point"), undefined);
  await input(inspector().querySelector('input[name="name"]'), "Created in a direction");
  await act(async () => globalThis.__selectionMap.onPointPositionChange({ lat: 10.3, lng: 123.9 }));
  await act(async () => inspector().querySelector("form").dispatchEvent(
    new window.Event("submit", { bubbles: true, cancelable: true }),
  ));
  await until(() => button("Save Direction"));
  assert.ok(globalThis.__selectionMap.transitPoints.some((item) => item.id === 4));
  await click(button("Cancel"));
  await click(button("Transit Points"));
  await until(() => globalThis.__selectionMap.context === "transit-points");
  await act(async () => globalThis.__selectionMap.onTransitPointSelect(point));
  await until(() => button("Delete Point") && !button("Delete Point").disabled);
  await openDelete();
  await click(dialogButton("Delete Point"));
  await until(() => !dialog());
  await click(button("Routes"));
  await until(() => globalThis.__selectionMap.context === "routes");
  assert.equal(globalThis.__selectionMap.transitPoints.some((item) => item.id === 4), false);
  await click([...container.querySelectorAll("button")].find((node) => node.textContent.includes("R1")));
  await click(button("Add Direction"));
  await until(() => inspector().querySelector('[role="combobox"]'));
  await act(async () => inspector().querySelector('[role="combobox"]').focus());
  assert.doesNotMatch(inspector().textContent, /Created in a direction/);
});

test("route render failure preserves shell navigation, retries locally and resets on pathname change", async () => {
  let shouldThrow = true;
  function BrokenPage() { if (shouldThrow) throw new Error("Render failure"); return React.createElement("p", null, "Recovered page"); }
  await act(async () => root.render(React.createElement(MemoryRouter, { initialEntries: ["/admin-panel/broken"] },
    React.createElement(Routes, null,
      React.createElement(Route, { path: "/admin-panel", element: React.createElement(Layout) },
        React.createElement(Route, { path: "broken", element: React.createElement(BrokenPage) }),
        React.createElement(Route, { path: "dashboard", element: React.createElement("p", null, "Working dashboard") }),
      ),
    ),
  )));
  assert.match(container.textContent, /This page could not be displayed/);
  assert.match(container.textContent, /Admin header/);
  assert.ok([...container.querySelectorAll("a")].find((node) => node.textContent === "Sidebar dashboard"));
  await click(button("Retry page"));
  assert.match(container.textContent, /This page could not be displayed/);
  shouldThrow = false;
  await click(button("Retry page"));
  assert.match(container.textContent, /Recovered page/);
  shouldThrow = true;
  // Re-enter a failed state then use the boundary's own Dashboard recovery link.
  await act(async () => root.render(null));
  await act(async () => root.render(React.createElement(MemoryRouter, { initialEntries: ["/admin-panel/broken"] },
    React.createElement(Routes, null, React.createElement(Route, { path: "/admin-panel", element: React.createElement(Layout) },
      React.createElement(Route, { path: "broken", element: React.createElement(BrokenPage) }),
      React.createElement(Route, { path: "dashboard", element: React.createElement("p", null, "Working dashboard") }),
    )),
  )));
  await click([...container.querySelectorAll("a")].find((node) => node.textContent === "Back to Admin Dashboard"));
  assert.match(container.textContent, /Working dashboard/);
  assert.doesNotMatch(container.textContent, /This page could not be displayed/);
});


test("ordinary query failures retain section Retry inside the route boundary", async () => {
  let fail = true;
  let reads = 0;
  function ApiPage() {
    const query = useQuery({
      queryKey: ["focused-section"],
      queryFn: async () => {
        reads += 1;
        if (fail) throw new Error("API unavailable");
        return "Section recovered";
      },
    });
    if (query.error) return React.createElement(DataErrorState, {
      title: "Section unavailable", onRetry: query.refetch,
    });
    return React.createElement("p", null, query.data ?? "Loading section");
  }
  await act(async () => root.render(React.createElement(QueryClientProvider, { client },
    React.createElement(MemoryRouter, { initialEntries: ["/admin-panel/section"] },
      React.createElement(Routes, null,
        React.createElement(Route, { path: "/admin-panel", element: React.createElement(Layout) },
          React.createElement(Route, { path: "section", element: React.createElement(ApiPage) }),
        ),
      ),
    ),
  )));
  await until(() => container.textContent.includes("Section unavailable"));
  assert.match(container.textContent, /Admin header/);
  assert.doesNotMatch(container.textContent, /This page could not be displayed/);
  fail = false;
  await click(button("Try Again"));
  await until(() => container.textContent.includes("Section recovered"));
  assert.equal(reads, 2);
});
