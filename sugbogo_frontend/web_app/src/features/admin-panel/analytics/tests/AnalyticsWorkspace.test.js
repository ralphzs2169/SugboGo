import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import React, { act } from "react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createServer } from "vite";
import { fixtureReport, fixtureTaxonomy } from "./dashboardFixtures.js";

const { JSDOM } = createRequire(resolve("../mobile/package.json"))("jsdom");
const originalCustomEvent = globalThis.CustomEvent;
const originalGetComputedStyle = globalThis.getComputedStyle;
let dom;
let server;
let Page;
let createRoot;
let root;
let container;
let client;
let reads;
let failures;
let overrides;
let initialEntries;
const originalResizeObserver = globalThis.ResizeObserver;

before(async () => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost", pretendToBeVisual: true });
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, Node: dom.window.Node, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, CustomEvent: dom.window.CustomEvent, MutationObserver: dom.window.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true });
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  ({ createRoot } = await import("react-dom/client"));
  server = await createServer({
    appType: "custom", ssr: { noExternal: ["recharts"] }, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: false },
    plugins: [{
      name: "dashboard-transport-and-chart-contract", enforce: "pre",
      resolveId(source) { if (source === "recharts") return "\0analytics-recharts"; },
      load(id) {
        if (id.replaceAll("\\", "/").endsWith("/analytics/components/GeographicDistributionMap.jsx")) return `import React from 'react'; export default function GeographicMap({cells,onSelect}) {return React.createElement('div', {'data-geographic-map':true}, cells.filter(cell=>cell.eligible_businesses>0).map((cell,index)=>React.createElement('button',{key:cell.id,onClick:()=>onSelect(cell.id)},'Select map area '+(index+1))));}`;
        if (id.replaceAll("\\", "/").endsWith("/shared/api/apiClient.js")) return "export default { get: (...args) => globalThis.__dashboardTransport(...args) };";
        if (id === "\0analytics-recharts") return `import React from 'react';
          const SeriesData = React.createContext([]);
          export const ResponsiveContainer = ({children}) => React.createElement('div', null, children);
          export const LineChart = ({data, children}) => React.createElement('div', {'data-chart': JSON.stringify(data),'data-chart-type':'line'}, children);
          export const BarChart = ({data, children, maxBarSize}) => React.createElement('div', {'data-chart': JSON.stringify(data),'data-chart-type':'bar','data-max-bar-size':maxBarSize}, React.Children.map(children, (child) => child?.type === 'defs' ? React.createElement('svg', null, child) : child));
          export const ComposedChart = ({data,children}) => React.createElement(SeriesData.Provider, {value:data}, React.createElement('div', {'data-chart':JSON.stringify(data),'data-chart-type':'line','data-area-fade':'true'}, React.Children.map(children, (child) => child?.type === 'defs' ? React.createElement('svg', null, child) : child)));
          export const Area = ({connectNulls}) => React.createElement('span', {'data-area-connect-nulls':String(connectNulls)});
          export const Line = ({dataKey,connectNulls,dot}) => {
            const rows = React.useContext(SeriesData);
            return React.createElement('span', {'data-series':dataKey,'data-series-type':'line','data-connect-nulls':String(connectNulls)},
              React.createElement('svg', {'data-observation-markers':true}, typeof dot === 'function' ? rows.map((row,index) => dot({index,cx:index * 10,cy:20,payload:row})) : null));
          };
          export const PieChart = ({children}) => React.createElement('div', {'data-pie-chart':true}, children);
          export const Pie = ({data,children}) => React.createElement('div', {'data-pie':JSON.stringify(data)},children);
          export const Cell = () => null;
          export const LabelList = () => null;
          export const Bar = ({dataKey,fill,stackId}) => React.createElement('span', {'data-series':dataKey,'data-series-type':'bar','data-fill':fill,'data-stack':stackId});
          export const XAxis = ({type,dataKey,domain,ticks}) => React.createElement('span',{'data-axis-type':type,'data-axis-key':dataKey,'data-domain':JSON.stringify(domain),'data-ticks':JSON.stringify(ticks)});
          export const YAxis = ({allowDecimals}) => React.createElement('span',{'data-allow-decimals':String(allowDecimals)});
          export const Tooltip = ({filterNull,formatter}) => React.createElement('span',{'data-filter-null':String(filterNull),'data-tooltip-zero':formatter?.(0,'Selected metric',{payload:{share_percent:0}})[0],'data-tooltip-missing':formatter?.(null,'Selected metric',{payload:{share_percent:null}})[0]});
          export const ReferenceArea = ({x1,x2}) => React.createElement("span", {"data-partial-start":x1,"data-partial-end":x2});
          export const CartesianGrid = () => null; export const Legend = () => React.createElement("span", {"data-legend":"true"});`;
      },
    }],
  });
  ({ default: Page } = await server.ssrLoadModule("/src/features/admin-panel/pages/Analytics.jsx"));
});

beforeEach(() => {
  initialEntries = ["/admin-panel/analytics?campaign=keep"];
  reads = [];
  failures = new Set();
  overrides = new Map();
  globalThis.__dashboardTransport = async (url, { params }) => {
    reads.push({ url, params });
    if (failures.has(url)) throw new Error(`Failed ${url}`);
    let report = url.includes("/taxonomy/") ? fixtureTaxonomy(url) : fixtureReport(url.replace("/admin/analytics/", ""), params);
    if (overrides.has(url)) report = await overrides.get(url)(report, params);
    return { data: { data: report } };
  };
  client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, gcTime: Infinity } } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
});

after(async () => {
  await server?.close();
  dom.window.close();
  globalThis.CustomEvent = originalCustomEvent;
  globalThis.getComputedStyle = originalGetComputedStyle;
  if (originalResizeObserver) globalThis.ResizeObserver = originalResizeObserver;
  else delete globalThis.ResizeObserver;
  for (const key of ["window", "document", "Node", "Element", "HTMLElement", "MutationObserver", "IS_REACT_ACT_ENVIRONMENT", "__dashboardTransport"]) delete globalThis[key];
});

async function until(predicate) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await act(async () => new Promise((done) => setTimeout(done, 10)));
  }
  assert.fail("Dashboard did not reach expected state");
}
async function mount() {
  await act(async () => root.render(React.createElement(QueryClientProvider, { client }, React.createElement(MemoryRouter, { initialEntries }, React.createElement(RouterProbe), React.createElement(Page)))));
  await until(() => reads.length >= 1 && client.isFetching() === 0);
  await act(async () => new Promise((done) => setTimeout(done, 10)));
}
const section = (title) => [...container.querySelectorAll("h2")].find((heading) => heading.textContent === title)?.closest("section");
const select = (label, within = container) => [...within.querySelectorAll("button[aria-haspopup]")].find((element) => element.getAttribute("aria-label")?.startsWith(`${label === "Interval" ? "Reporting interval" : label}:`));
const requests = (route) => reads.filter(({ url }) => url === `/admin/analytics/${route}`);
const click = async (element) => act(async () => { await element.click(); });
async function choose(label, value, within = container) {
  if (label === "Discovery metric") {
    await click(container.querySelector(`#discovery-trend-metrics-${value}`));
    await until(() => client.isFetching() === 0);
    await act(async () => new Promise((done) => setTimeout(done, 10)));
    return;
  }
  const labels = { profile_visits: "Recorded profile visits", eligible_businesses: "Business distribution", daily: "Daily", weekly: "Weekly", "2": "Cafes", "1": "Food" };
  const dimension = /category/i.test(label) ? "Category" : /cluster/i.test(label) ? "Cluster" : null;
  if (dimension) {
    const target = within === container
      ? section("Geographic Distribution")
      : within;
    await click(target.querySelector('[aria-haspopup="dialog"][aria-label$=" filters"]'));
    let panel = target.querySelector('[role="dialog"]');
    await click(panel.querySelector(`[aria-label="Choose ${dimension} filter"]`));
    panel = target.querySelector('[role="dialog"]');
    const optionLabel = value === "" ? (dimension === "Category" ? "All categories" : "All clusters") : (labels[value] ?? value);
    await click([...panel.querySelectorAll("ul button")].find((button) => button.textContent.trim() === optionLabel));
  } else {
    const trigger = select(label, within);
    await click(trigger);
    const menu = trigger.parentElement.querySelector('[role="menu"]');
    await click([...menu.querySelectorAll('[role="menuitemradio"]')].find((option) => option.textContent.trim() === (labels[value] ?? value)));
  }
  await until(() => client.isFetching() === 0);
  await act(async () => new Promise((done) => setTimeout(done, 10)));
}
async function choosePeriod(period) {
  await click(container.querySelector('[aria-label^="Reporting period:"]'));
  await click([...container.querySelectorAll('[role="menuitemradio"]')].find((button)=>button.textContent === `Last ${period} days`));
}

/** Exposes router navigation in the integration harness without replacing browser history semantics. */
function RouterProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return React.createElement("div", null,
    React.createElement("output", { "data-url": true }, location.search),
    React.createElement("button", { "data-back": true, onClick: () => navigate(-1) }, "Back"),
    React.createElement("button", { "data-forward": true, onClick: () => navigate(1) }, "Forward"));
}
async function tab(name) {
  await click([...container.querySelectorAll("[role='tab']")].find((button) => button.textContent === name));
  await until(() => client.isFetching() === 0);
  await act(async () => new Promise((done) => setTimeout(done, 10)));
}

test("workspace mounts only Growth reports and reuses cached queries with retained selections", async () => {
  await mount();
  assert.equal(reads.length, 5);
  assert.equal(requests("onboarding/").length, 0);
  assert.equal(requests("attention-queue/").length, 0);
  assert.equal(reads.filter(({url}) => url.includes("taxonomy")).length, 0);
  await choose("Discovery metric", "saves");
  const count = requests("discovery-trend/").length;
  await tab("Operations");
  assert.ok(section("Merchant Onboarding"));
  assert.equal(requests("change-requests/").length, 0);
  assert.equal(requests("attention-queue/").length, 0);
  assert.equal(section("Discovery Activity"), undefined);
  await tab("Growth & Discovery");
  assert.equal(container.querySelector("#discovery-trend-metrics-saves").getAttribute("aria-selected"), "true");
  assert.equal(requests("discovery-trend/").length, count);
  assert.equal(requests("discovery-summary/").length, 1);
});

test("workspace sticky controls preserve global dates, URL parameters and browser Back/Forward", async () => {
  await mount();
  const controls = container.querySelector('[role="region"][aria-label="Analytics workspace controls"]');
  assert.ok(controls);
  assert.equal(controls.querySelectorAll('[role="tablist"]').length, 1);
  assert.equal(controls.querySelectorAll('[aria-label^="Reporting period:"]').length, 0);
  assert.equal(container.querySelectorAll('[aria-label^="Reporting period:"]').length, 1);
  const originalRect = controls.getBoundingClientRect;
  controls.style.top = "64px";
  await act(async () => container.querySelector('[aria-label^="Reporting period:"]').focus());
  controls.getBoundingClientRect = () => ({ top: 64 });
  await act(async () => { window.dispatchEvent(new dom.window.Event("scroll")); await new Promise((resolve) => setTimeout(resolve, 30)); });
  assert.equal(controls.querySelectorAll('[aria-label^="Reporting period:"]').length, 1);
  assert.equal(document.activeElement, controls.querySelector('[aria-label^="Reporting period:"]'));
  assert.equal(container.querySelectorAll('[aria-label^="Reporting period:"]').length, 1);
  controls.getBoundingClientRect = () => ({ top: 120 });
  await act(async () => { window.dispatchEvent(new dom.window.Event("scroll")); await new Promise((resolve) => setTimeout(resolve, 30)); });
  assert.equal(controls.querySelectorAll('[aria-label^="Reporting period:"]').length, 0);
  assert.equal(document.activeElement, container.querySelector('[aria-label^="Reporting period:"]'));
  controls.getBoundingClientRect = originalRect;
  await choosePeriod("90");
  await until(() => client.isFetching() === 0);
  await tab("Operations");
  assert.equal(requests("onboarding/").at(-1).params.period, "90");
  assert.match(container.querySelector("[data-url]").textContent, /campaign=keep.*tab=operations/);
  await tab("Community & Trust");
  assert.equal(requests("attention-queue/").length, 0);
  assert.equal(requests("community-health/").at(-1).params.period, "90");
  await click(container.querySelector("[data-back]"));
  await until(() => Boolean(section("Merchant Onboarding")));
  assert.match(container.querySelector('[aria-label^="Reporting period:"]').textContent,/Last 90 days/);
  assert.equal(container.querySelector('[aria-label="Analytics workspace controls"]'), controls);
  await click(container.querySelector("[data-forward]"));
  await until(() => Boolean(section("Community Health")));
});

test("an open custom range preserves its draft and focused input through both sticky transitions", async () => {
  await mount();
  const originalReads = reads.length;
  const controls = container.querySelector('[aria-label="Analytics workspace controls"]');
  controls.style.top = "64px";
  await click(container.querySelector('[aria-label^="Reporting period:"]'));
  await click([...container.querySelectorAll('[role="menuitemradio"]')].find((button) => button.textContent === "Custom range"));
  const inputs = [...container.querySelectorAll('input[type="date"]')];
  await act(async () => {
    for (const [index, value] of ["2026-10-01", "2026-10-07"].entries()) {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(inputs[index], value);
      inputs[index].dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    }
    inputs[1].focus();
  });
  for (const top of [64, 120]) {
    controls.getBoundingClientRect = () => ({ top });
    await act(async () => {
      window.dispatchEvent(new dom.window.Event("scroll"));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    assert.equal(container.querySelectorAll('input[type="date"]').length, 2);
    assert.equal(container.querySelectorAll('input[type="date"]')[1], inputs[1]);
    assert.equal(inputs[0].value, "2026-10-01");
    assert.equal(inputs[1].value, "2026-10-07");
    assert.equal(document.activeElement, inputs[1]);
    assert.equal(reads.length, originalReads);
  }
  await click([...container.querySelectorAll("button")].find((button) => button.textContent === "Apply range"));
  await until(() => client.isFetching() === 0);
  assert.deepEqual(requests("platform-growth/").at(-1).params, {
    period: "custom", start_date: "2026-10-01", end_date: "2026-10-07", interval: "weekly",
  });
  assert.equal(container.querySelectorAll('[aria-label^="Reporting period:"]').length, 1);
});

test("a source outage can be retried without refreshing sibling reports or the page", async () => {
  initialEntries = ["/admin-panel/analytics?tab=business-ecosystem"];
  overrides.set("/admin/analytics/discovery-heatmap/", (report) => ({
    ...report, cells: null, meta: { ...report.meta, availability: "unavailable" },
  }));
  await mount();
  const geographic = section("Geographic Distribution");
  assert.match(geographic.textContent, /approved geographic grid is unavailable/);
  const retries = [...geographic.querySelectorAll("button")].filter((button) => button.textContent === "Retry");
  assert.equal(retries.length, 1);
  const originalReads = reads.length;
  overrides.delete("/admin/analytics/discovery-heatmap/");
  await click(retries[0]);
  await until(() => Boolean(geographic.querySelector("[data-geographic-map]")));
  assert.equal(reads.length, originalReads + 1);
  assert.equal(requests("discovery-heatmap/").length, 2);
});

test("failed summary refresh identifies retained values and Retry leaves the successful trend alone", async () => {
  await mount();
  failures.add("/admin/analytics/discovery-summary/");
  const trends = requests("discovery-trend/").length;
  await act(async () => {
    await client.invalidateQueries({ queryKey: ["admin", "analytics", "discoverySummary"] });
  });
  const activity = section("Discovery Activity");
  await until(() => activity.textContent.includes("Showing previously loaded data."));
  assert.equal(requests("discovery-trend/").length, trends);
  assert.ok(activity.querySelector("[data-chart]"));
  failures.clear();
  await click([...activity.querySelectorAll("button")].find((button) => button.textContent === "Retry summary"));
  await until(() => !activity.textContent.includes("Showing previously loaded data."));
  assert.equal(requests("discovery-trend/").length, trends);
});

test("geographic filters share complete paginated taxonomy options", async () => {
  initialEntries = ["/admin-panel/analytics?tab=business-ecosystem"];
  overrides.set("/admin/taxonomy/clusters/", (report, params) => params.page === 1
    ? { ...report, pagination: { has_next: true } }
    : { items: [{ id: 5, name: "Later-page cluster" }], pagination: { has_next: false } });
  await mount();
  const clusters = client.getQueryData(["admin", "analytics", "taxonomy", "clusters"]);
  assert.deepEqual(clusters.map((cluster) => cluster.name), ["Food", "Arts", "Later-page cluster"]);
  assert.ok(section("Geographic Distribution"));
  const optionReads = reads.filter(({ url }) => url === "/admin/taxonomy/clusters/");
  assert.deepEqual(optionReads.map(({ params }) => params.page), [1, 2]);
});

test("workspace deep links isolate Operations errors and Retry", async () => {
  initialEntries = ["/admin-panel/analytics?tab=operations"];
  overrides.set("/admin/analytics/onboarding/", (report) => ({
    ...report,
    review_turnaround: { ...report.review_turnaround, median_hours: 0.05 },
  }));
  failures.add("/admin/analytics/onboarding/");
  await mount();
  assert.equal(reads.length, 1);
  assert.match(section("Merchant Onboarding").textContent, /Unable to load/);
  failures.clear();
  await click([...section("Merchant Onboarding").querySelectorAll("button")].find((button) => button.textContent === "Retry"));
  await until(() => section("Merchant Onboarding").textContent.includes("2 overdue"));
  assert.equal(requests("onboarding/").length, 2);
  const onboarding = section("Merchant Onboarding");
  assert.equal(onboarding.querySelector("[data-chart]"), null);
  const [performance, rejection] = onboarding.querySelector('[class~="lg:grid-cols-2"]').children;
  assert.equal(performance.parentElement, rejection.parentElement);
  assert.ok(performance.parentElement.classList.contains("grid-cols-1"));
  assert.ok(performance.parentElement.classList.contains("lg:grid-cols-2"));
  assert.deepEqual([performance, rejection].map((column) => column.querySelector("h3").textContent), ["Review performance", "Rejection breakdown"]);
  const cards = performance.querySelector('[class~="grid-cols-2"]');
  assert.deepEqual([...cards.querySelectorAll("h3")].map((heading) => heading.textContent), ["Pending & overdue", "SLA compliance", "Median turnaround", "Post-rejection recovery"]);
  assert.deepEqual([...cards.children].map((card) => card.textContent), [
    "Pending & overdue8 pending2 overdueCurrent queue",
    "SLA compliance100%All-time",
    "Median turnaround3 minSelected period",
    "Post-rejection recovery50%All-time · as of now",
  ]);
  assert.match(performance.querySelector('[aria-label="About SLA compliance"]').getAttribute("data-tooltip-content"), /classified recorded reviews/);
  assert.match(performance.querySelector('[aria-label="About Median turnaround"]').getAttribute("data-tooltip-content"), /selected period/);
  assert.match(rejection.textContent, /Identity.*Location/);
  assert.equal(onboarding.querySelector("header a").getAttribute("href"), "/admin-panel/businesses/applications");
  await click([...onboarding.querySelectorAll("button")].find((button) => button.textContent.includes("View data")));
  const drawer = document.querySelector("dialog[open]");
  assert.match(drawer.querySelector('[aria-label="About application workload"]').getAttribute("data-tooltip-content"), /independent event counts/);
  assert.match(drawer.textContent, /Applications submitted/);
  assert.match(drawer.textContent, /Review decisions/);
  assert.doesNotMatch(drawer.textContent, /Completed reviews/);
});

test("workspace invalid tabs fall back safely and arrow keys activate semantic panels", async () => {
  initialEntries = ["/admin-panel/analytics?tab=invalid"];
  await mount();
  const selected = container.querySelector("[role='tab'][aria-selected='true']");
  assert.equal(selected.textContent, "Growth & Discovery");
  await act(async () => selected.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  await until(() => Boolean(section("Merchant Onboarding")));
  const active = container.querySelector("[role='tab'][aria-selected='true']");
  assert.equal(active.textContent, "Operations");
  assert.equal(document.activeElement, active);
  assert.equal(container.querySelector("[role='tabpanel']").getAttribute("aria-labelledby"), active.id);
});


test("geographic distribution reuses its query across modes and keeps zero, unavailable and exact values distinct", async () => {
  await mount();
  assert.equal(requests("discovery-heatmap/").length, 0);
  await tab("Business Ecosystem");
  const geographic = section("Geographic Distribution");
  assert.ok(geographic);
  assert.equal(geographic.parentElement.getAttribute("role"), "tabpanel");
  assert.equal(requests("discovery-heatmap/").length, 1);
  assert.equal(geographic.querySelector('[aria-label="Geographic area"]'), null);
  assert.doesNotMatch(geographic.textContent, /grid:1:/);
  assert.match(geographic.textContent, /Select an area on the map to inspect it\./);
  assert.equal(geographic.querySelector("h3"), null);
  assert.match(geographic.textContent, /Businesses per grid area/);
  assert.equal(geographic.textContent.match(/Visit recording coverage unverified/g).length, 1);
  assert.doesNotMatch(geographic.textContent, /Business inventory reflects current records|Current eligible businesses by area/);
  await click([...geographic.querySelectorAll("button")].find((button) => button.textContent === "Select map area 1"));
  assert.match(geographic.textContent, /2 businesses/);
  assert.match(geographic.textContent, /0 recorded profile visits · selected period/);
  await click([...geographic.querySelectorAll("button")].find((button) => button.textContent === "Clear selection"));
  assert.match(geographic.textContent, /Select an area on the map to inspect it\./);
  assert.equal(geographic.querySelector("h3"), null);
  await click([...geographic.querySelectorAll("button")].find((button) => button.textContent === "Select map area 2"));
  assert.match(geographic.textContent, /Unavailable recorded profile visits/);
  await choose("Metric", "profile_visits");
  assert.equal(requests("discovery-heatmap/").length, 1);
  assert.match(geographic.textContent, /Visit intensity unavailable/);
  assert.match(geographic.textContent, /Recorded profile visits per grid area/);
  assert.match(geographic.textContent, /Selected area/);
  assert.match(geographic.textContent, /1 businesses · current inventory/);
  await choose("Category", "2");
  assert.equal(requests("discovery-heatmap/").at(-1).params.category, 2);
  assert.match(geographic.textContent, /Select an area on the map to inspect it\./);
  await click([...geographic.querySelectorAll("button")].find((button) => button.textContent === "Select map area 1"));
  await choose("Cluster", "1");
  assert.match(geographic.textContent, /Select an area on the map to inspect it\./);
  assert.equal(requests("discovery-heatmap/").at(-1).params.category, undefined);
  await click([...geographic.querySelectorAll("button")].find((button) => button.textContent === "Select map area 1"));
  await choosePeriod("7");
  await until(() => section("Geographic Distribution")?.textContent.includes("Select an area on the map to inspect it.") && requests("discovery-heatmap/").at(-1)?.params.period === "7" && client.isFetching() === 0);
  const updatedGeographic = section("Geographic Distribution");
  assert.match(updatedGeographic.textContent, /Select an area on the map to inspect it\./);
  assert.equal(requests("discovery-heatmap/").at(-1).params.period, "7");
  await click([...updatedGeographic.querySelectorAll("button")].find((button) => button.textContent.includes("View data")));
  const drawer = document.querySelector("dialog[open]");
  assert.match(drawer.textContent, /Current businesses/);
  assert.match(drawer.textContent, /Zero recorded visits/);
  assert.match(drawer.textContent, /Visits unavailable/);
  assert.match(drawer.textContent, /Missing location/);
  assert.doesNotMatch(drawer.textContent, /grid:1:|missing_location/);
  assert.match(drawer.textContent, /not explorer location, foot traffic/);
  assert.match(drawer.textContent, /1 km² projected area/);
  assert.match(drawer.textContent, /Coverage is not fully verified/);
  const inspect = drawer.querySelector('[aria-label="Inspect area 1"]');
  assert.equal(inspect.getAttribute("aria-pressed"), "false");
  await click(inspect);
  assert.match(updatedGeographic.textContent, /Selected area/);
  assert.match(updatedGeographic.textContent, /0 recorded profile visits/);
});

test("geographic distribution clears selection for changed geometry or a removed populated cell", async () => {
  initialEntries = ["/admin-panel/analytics?tab=business-ecosystem"];
  await mount();
  await until(() => client.isFetching() === 0);
  const geographic = section("Geographic Distribution");
  const selectFirstArea = () => click([...geographic.querySelectorAll("button")].find((button) => button.textContent === "Select map area 1"));
  const query = client.getQueryCache().findAll().find((row) => row.queryKey[2] === "discoveryHeatmap");
  await selectFirstArea();
  await act(async () => {
    client.setQueryData(query.queryKey, (report) => ({
      ...report,
      cells: report.cells.map((cell, index) => index === 0 ? { ...cell, eligible_businesses: 3 } : cell),
    }));
  });
  await until(() => geographic.textContent.includes("3 businesses"));
  assert.match(geographic.textContent, /Selected area/);
  await act(async () => {
    client.setQueryData(query.queryKey, (report) => ({ ...report, definition: { version: "changed-grid" } }));
  });
  await until(() => geographic.textContent.includes("Select an area on the map to inspect it."));
  await selectFirstArea();
  await act(async () => {
    client.setQueryData(query.queryKey, (report) => ({ ...report, scope: { boundary_wkb_sha256: "changed-boundary" } }));
  });
  await until(() => geographic.textContent.includes("Select an area on the map to inspect it."));
  await selectFirstArea();
  await act(async () => {
    client.setQueryData(query.queryKey, (report) => ({
      ...report,
      cells: report.cells.map((cell, index) => index === 0 ? { ...cell, eligible_businesses: 0 } : cell),
    }));
  });
  await until(() => geographic.textContent.includes("Select an area on the map to inspect it."));
  assert.equal(geographic.querySelector("h3"), null);
  assert.equal(requests("discovery-heatmap/").length, 1);
});

test("shared table tabs retain their default click and count presentation without analytics semantics", async () => {
  const { default: TableTabs } = await server.ssrLoadModule("/src/features/admin-panel/components/data-table/TableTabs.jsx");
  let changed;
  await act(async () => root.render(React.createElement(TableTabs, {
    tabs: [{ id: "pending", label: "Pending", count: 3 }, { id: "done", label: "Done" }],
    activeTab: "pending", onTabChange: (value) => { changed = value; },
  })));
  assert.match(container.textContent, /Pending3/);
  assert.equal(container.querySelector("[role='tablist']"), null);
  const buttons = container.querySelectorAll("button");
  assert.ok(buttons[0].classList.contains("cursor-pointer"));
  await click(buttons[1]);
  assert.equal(changed, "done");
  assert.equal(reads.length, 0);
});

 test("sources rank all categories, expose exact values, and reuse period cache", async () => {
  await mount();
  const report = section("First Profile Visit Source");
  assert.ok(report);
  const rows = JSON.parse(report.querySelector("[data-chart]").getAttribute("data-chart"));
  assert.equal(rows.length, 7);
  assert.equal(rows[0].label, "Map");
  assert.equal(rows.at(-1).label, "Unknown");
  assert.equal(rows.at(-1).color, "var(--color-neutral)");
  assert.equal(rows[1].label, "Explore");
  await click([...report.querySelectorAll("button")].find((button) => button.textContent.includes("View data")));
  assert.match(document.querySelector("dialog[open]").textContent, /66.67/);
  await click(document.querySelector('[aria-label="Close First Profile Visit Source details"]'));
  await tab("Operations");
  const count = requests("discovery-sources/").length;
  await tab("Growth & Discovery");
  assert.equal(requests("discovery-sources/").length, count);
  await choosePeriod("90");
  await until(() => client.isFetching() === 0);
  assert.equal(requests("discovery-sources/").at(-1).params.period, "90");
 });

 test("sources independently recover errors and distinguish zero from unavailable", async () => {
  failures.add("/admin/analytics/discovery-sources/");
  await mount();
  assert.match(section("First Profile Visit Source").textContent, /Unable to load/);
  failures.clear();
  overrides.set("/admin/analytics/discovery-sources/", (report) => ({...report, total_profile_visits:0, sources:report.sources.map((row) => ({...row,count:0,share_percent:null}))}));
  await click([...section("First Profile Visit Source").querySelectorAll("button")].find((button) => button.textContent === "Retry"));
  await until(() => client.isFetching() === 0);
  await until(() => section("First Profile Visit Source").textContent.includes("No profile visits were recorded"));
  overrides.set("/admin/analytics/discovery-sources/", (report) => ({...report, total_profile_visits:null, sources:null, meta:{...report.meta,availability:"unavailable"}}));
  await act(async () => { await client.invalidateQueries({queryKey:["admin","analytics","discoverySources"]}); });
  await until(() => section("First Profile Visit Source").textContent.includes("does not mean zero visits"));
 });

test("sources remain dormant on other tabs and retain cached data after refresh failure", async () => {
  initialEntries = ["/admin-panel/analytics?tab=operations"];
  await mount();
  assert.equal(requests("discovery-sources/").length, 0);
  await tab("Growth & Discovery");
  failures.add("/admin/analytics/discovery-sources/");
  await act(async () => { await client.invalidateQueries({queryKey:["admin","analytics","discoverySources"]}); });
  await until(() => section("First Profile Visit Source").textContent.includes("Showing previously loaded data."));
  assert.ok(section("First Profile Visit Source").querySelector("[data-chart]"));
  failures.clear();
  await click([...section("First Profile Visit Source").querySelectorAll("button")].find((button) => button.textContent === "Retry"));
  await until(() => client.isFetching() === 0);
  await until(() => !section("First Profile Visit Source").textContent.includes("Refresh failed"));
});

const accountTrendButton = () => container.querySelector("#discovery-trend-metrics-distinct_engaged_explorers");

async function selectAccounts() {
  await click(accountTrendButton());
  await until(() => client.isFetching() === 0 && section("Discovery Activity").querySelector("[data-chart]"));
}

test("discovery accounts reuse trend parameters, bucket values, drawer and cache without summing", async () => {
  overrides.set("/admin/analytics/discovery-trend/", (report, params) => params.metric === "distinct_engaged_explorers" ? {
    ...report, value: 3, series: [{date:"2026-10-01",value:2},{date:"2026-10-02",value:2}],
    timeline: report.timeline.slice(0, 4).map((row, index) => ({...row,value:[2,2,null,0][index]})),
  } : report);
  await mount();
  await selectAccounts();
  assert.equal(accountTrendButton().getAttribute("aria-selected"), "true");
  assert.equal(requests("discovery-trend/").at(-1).params.metric, "distinct_engaged_explorers");
  assert.equal(requests("discovery-trend/").at(-1).params.interval, "weekly");
  const report = section("Discovery Activity");
  assert.match(report.textContent, /Distinct discovery participants by week/);
  const rows = JSON.parse(report.querySelector("[data-chart]").getAttribute("data-chart"));
  assert.deepEqual(rows.map((row) => row.value), [2,2,null,0]);
  assert.equal(report.querySelectorAll('[aria-label="Recorded discovery summaries"] button').length, 0);
  await click(report.querySelector('[aria-label="About Discovery Activity"]'));
  await until(() => document.querySelector("dialog[open]"));
  assert.match(document.querySelector("dialog[open]").textContent, /must never be summed/);
  assert.match(document.querySelector("dialog[open]").textContent, /not general active-user or retention measures/);
  await click(document.querySelector('[aria-label="Close Discovery Activity details"]'));
  await click([...report.querySelectorAll("button")].find((button) => button.textContent.includes("View data")));
  assert.match(document.querySelector("dialog[open]").textContent, /Participating Accounts/);
  await click(document.querySelector('[aria-label="Close Discovery Activity details"]'));
  const count = requests("discovery-trend/").length;
  await choose("Discovery metric", "saves");
  await selectAccounts();
  assert.equal(requests("discovery-trend/").length, count + 1);
  await choose("Interval", "daily", report);
  await until(() => client.isFetching() === 0);
  assert.equal(requests("discovery-trend/").at(-1).params.interval, "daily");
  await choosePeriod("7");
  await until(() => client.isFetching() === 0);
  assert.equal(requests("discovery-trend/").at(-1).params.period, "7");
  await tab("Operations");
  const inactiveCount = requests("discovery-trend/").length;
  await choosePeriod("90");
  await until(() => client.isFetching() === 0);
  assert.equal(requests("discovery-trend/").length, inactiveCount);
});

test("account trend handles unavailable and healthy zero without fabricated observations", async () => {
  overrides.set("/admin/analytics/discovery-trend/", (report, params) => params.metric === "distinct_engaged_explorers" ? {...report,value:null,series:null,timeline:null,meta:{...report.meta,availability:"unavailable"}} : report);
  await mount();
  await click(accountTrendButton());
  await until(() => section("Discovery Activity").textContent.includes("Discovery activity is currently unavailable"));
  assert.equal(section("Discovery Activity").querySelector("[data-chart]"), null);
  overrides.set("/admin/analytics/discovery-trend/", (report) => ({...report,value:0,series:[],timeline:report.timeline.map((row) => ({...row,value:null}))}));
  await choosePeriod("7");
  await until(() => section("Discovery Activity").textContent.includes("No participating accounts were recorded"));
  const rows = JSON.parse(section("Discovery Activity").querySelector("[data-chart]").getAttribute("data-chart"));
  assert.ok(rows.every((row) => row.value === null));
});

test("account trend retry is independent and retains cached observations on refresh failure", async () => {
  await mount();
  failures.add("/admin/analytics/discovery-trend/");
  await click(accountTrendButton());
  await until(() => section("Discovery Activity").textContent.includes("Unable to load report"));
  assert.equal(section("Discovery Activity").querySelector("[data-chart]"), null);
  const sourceCount = requests("discovery-sources/").length;
  failures.clear();
  await click([...section("Discovery Activity").querySelectorAll("button")].find((button) => button.textContent === "Retry"));
  await until(() => section("Discovery Activity").querySelector("[data-chart]"));
  failures.add("/admin/analytics/discovery-trend/");
  await act(async () => { await client.invalidateQueries({queryKey:["admin","analytics","discoveryTrend"]}); });
  await until(() => section("Discovery Activity").textContent.includes("Showing previously loaded data."));
  assert.ok(section("Discovery Activity").querySelector("[data-chart]"));
  assert.equal(requests("discovery-sources/").length, sourceCount);
});

test("transportation donut reconciles methods and drawer destinations with period cache reuse", async () => {
  overrides.set("/admin/analytics/transportation-planning/", (report) => ({
    ...report,
    total_requests: 11,
    methods: [
      { method: "ROAD_ROUTE", label: "Road routes", count: 4, share_percent: 36.36 },
      { method: "JEEPNEY", label: "Jeepney guidance", count: 7, share_percent: 63.64 },
      { method: "OTHER", label: "Other recorded methods", count: 0, share_percent: 0 },
    ],
    destinations: [{ ...report.destinations[0], count: 11, road_route: 4, jeepney: 7 }],
  }));
  await mount();
  const report = section("Transportation Planning");
  const methods = JSON.parse(report.querySelector("[data-pie]").getAttribute("data-pie"));
  assert.equal(methods.reduce((sum,row) => sum + row.count,0), 11);
  assert.match(report.textContent, /36\.4%/);
  assert.match(report.textContent, /63\.6%/);
  assert.doesNotMatch(report.textContent, /36\.36%|Other recorded methods/);
  assert.equal(report.querySelector('[aria-label^="Reporting interval:"]'), null);
  assert.equal(methods.find((row) => row.method === "OTHER").count, 0);
  assert.match(report.textContent, /Distinct requesting accounts: 2/);
  assert.match(report.textContent, /not completed journeys/);
  assert.ok(report.querySelector('[class~="@lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"]').contains(report.querySelector("[data-pie]")));
  await click([...report.querySelectorAll("button")].find((button) => button.textContent.includes("View data")));
  assert.match(document.querySelector("dialog[open]").textContent, /Recorded planning activity/);
  assert.match(document.querySelector("dialog[open]").textContent, /36\.36%/);
  assert.match(document.querySelector("dialog[open]").textContent, /Other recorded methods/);
  assert.equal(document.querySelector('dialog[open] a').getAttribute("href"), "/admin-panel/businesses/10");
  await click(document.querySelector('[aria-label="Close Transportation Planning details"]'));
  await click(report.querySelector('[aria-label="About Transportation Planning"]'));
  assert.match(document.querySelector("dialog[open]").textContent, /recording completeness and freshness are unverified/);
  assert.match(document.querySelector("dialog[open]").textContent, /some planning attempts may not have been captured/);
  assert.match(document.querySelector("dialog[open]").textContent, /At most one request/);
  assert.match(document.querySelector("dialog[open]").textContent, /Recording began/);
  await click(document.querySelector('[aria-label="Close Transportation Planning details"]'));
  const count = requests("transportation-planning/").length;
  await tab("Operations");
  await tab("Growth & Discovery");
  assert.equal(requests("transportation-planning/").length,count);
  await click([...section("Transportation Planning").querySelectorAll("button")].find((button) => button.textContent.includes("View data")));
  await choose("Interval", "daily", document.querySelector("dialog[open]"));
  await until(() => client.isFetching() === 0);
  assert.equal(requests("transportation-planning/").at(-1).params.interval,"daily");
  await click(document.querySelector('[aria-label="Close Transportation Planning details"]'));
  await choosePeriod("7");
  await until(() => client.isFetching() === 0);
  assert.equal(requests("transportation-planning/").at(-1).params.period,"7");
});

test("transportation shows nonzero Other methods normally in the period composition", async () => {
  overrides.set("/admin/analytics/transportation-planning/", (report) => ({
    ...report,
    total_requests: 7,
    methods: report.methods.map((row) => row.method === "OTHER"
      ? { ...row, count: 2, share_percent: 28.57 }
      : { ...row, share_percent: row.count / 7 * 100 }),
  }));
  await mount();
  const legend = section("Transportation Planning").querySelector("dl");
  assert.match(legend.textContent, /Other recorded methods2 · 28\.6%/);
  assert.equal(legend.querySelectorAll("dt").length, 3);
});

test("transportation separates zero, unavailable and request failure with independent retry", async () => {
  initialEntries=["/admin-panel/analytics?tab=operations"];
  await mount();
  assert.equal(requests("transportation-planning/").length,0);
  failures.add("/admin/analytics/transportation-planning/");
  await tab("Growth & Discovery");
  assert.match(section("Transportation Planning").textContent,/Unable to load/);
  const sources=requests("discovery-sources/").length;
  failures.clear();
  overrides.set("/admin/analytics/transportation-planning/", (report) => ({...report,total_requests:0,methods:report.methods.map((row)=>({...row,count:0,share_percent:null}))}));
  await click([...section("Transportation Planning").querySelectorAll("button")].find((button)=>button.textContent === "Retry"));
  await until(()=>section("Transportation Planning").textContent.includes("No transportation-planning requests"));
  assert.equal(section("Transportation Planning").querySelector("[data-pie]"),null);
  assert.equal(requests("discovery-sources/").length,sources);
  overrides.set("/admin/analytics/transportation-planning/", (report) => ({...report,total_requests:null,methods:null,meta:{...report.meta,availability:"unavailable"}}));
  await choosePeriod("7");
  await until(()=>section("Transportation Planning").textContent.includes("unavailable, not zero"));
  assert.equal(section("Transportation Planning").querySelector("[data-pie]"),null);
});

test("transportation keeps cached donut on refresh failure and discloses pretracking periods", async () => {
  await mount();
  failures.add("/admin/analytics/transportation-planning/");
  await act(async () => { await client.invalidateQueries({queryKey:["admin","analytics","transportationPlanning"]}); });
  await until(()=>section("Transportation Planning").textContent.includes("Showing previously loaded data."));
  assert.ok(section("Transportation Planning").querySelector("[data-pie]"));
  failures.clear();
  overrides.set("/admin/analytics/transportation-planning/", (report) => ({...report,total_requests:null,methods:null,meta:{...report.meta,availability:"unavailable",partial_reasons:["tracking_not_started_in_period"]}}));
  await choosePeriod("7");
  await until(()=>section("Transportation Planning").textContent.includes("before transportation tracking began"));
  assert.equal(section("Transportation Planning").querySelector("[data-pie]"),null);
});

test("report titles open readable About drawers while footer reliability stays in a tooltip across Analytics", async () => {
  overrides.set("/admin/analytics/discovery-sources/", (report) => ({ ...report, meta: { ...report.meta, data_through: null, partial_reasons: ["best_effort_delivery", "current_day_incomplete", "coverage_unverified", "freshness_unverified"] } }));
  await mount();
  const groups = [
    [null, ["Platform Growth", "Discovery Activity", "First Profile Visit Source", "Transportation Planning"]],
    ["Operations", ["Merchant Onboarding"]],
    ["Community & Trust", ["Community Health", "Specialty Support"]],
    ["Business Ecosystem", ["Geographic Distribution"]],
  ];
  for (const [topic, titles] of groups) {
    if (topic) await tab(topic);
    const panel = container.querySelector('[role="tabpanel"][id^="analytics-topics-panel-"]');
    const reportHeadings = [...panel.querySelectorAll('section > header button[aria-label^="About "][aria-haspopup="dialog"]')]
      .map((button) => button.parentElement.querySelector("h2").textContent);
    assert.deepEqual(reportHeadings, titles);
    for (const title of titles) {
      const report = section(title);
      const trigger = report.querySelector('button[aria-label="About ' + title + '"]');
      const footer = report.querySelector("footer");
      assert.ok(report.querySelector("header").contains(trigger));
      assert.equal(trigger.parentElement.querySelector("h2").textContent, title);
      assert.equal(trigger.getAttribute("aria-haspopup"), "dialog");
      assert.equal(footer.querySelector('[aria-label="About ' + title + '"]'), null);
      const reliability = footer.querySelector('button[aria-label="' + title + ' data reliability"]');
      assert.ok(reliability.getAttribute("data-tooltip-content"));
      const count = reads.length;
      await click(reliability);
      assert.equal(document.querySelector("dialog[open]"), null);
      await act(async () => trigger.focus());
      if (title === "First Profile Visit Source") {
        await until(() => document.querySelector('[role="tooltip"]')?.textContent.includes("Later visits to the same business that day are not counted again."));
      }
      await click(trigger);
      const drawer = document.querySelector("dialog[open]");
      assert.match(drawer.textContent, /What this report shows/);
      assert.match(drawer.textContent, /How the numbers are calculated/);
      assert.match(drawer.textContent, /Important limitations/);
      assert.match(drawer.textContent, /Data reliability/);
      assert.match(drawer.textContent, /PHT/);
      assert.equal(drawer.querySelector("h2 svg"), null);
      assert.ok([...drawer.querySelectorAll("h3")].every((heading) => heading.querySelector('svg[aria-hidden="true"]')));
      assert.equal(drawer.querySelector("pre"), null);
      assert.doesNotMatch(drawer.textContent, /Technical details|best_effort_delivery|coverage_verified|partial_reasons|generated_at|end_exclusive|PROFILE_VISIT|MongoDB|half-open|Asia\/Manila/);
      if (title === "First Profile Visit Source") {
        assert.match(drawer.textContent, /latest fully captured date has not been confirmed/);
        const description = document.getElementById(report.getAttribute("aria-describedby"));
        assert.equal(description.textContent, "Where explorers first opened each business profile each day. Later visits to the same business that day are not counted again.");
        assert.equal(trigger.getAttribute("data-tooltip-content"), "Where explorers first opened each business profile each day. Later visits to the same business that day are not counted again. Select for more details.");
        assert.match(drawer.textContent, /Explorer or Merchant account/);
        assert.match(drawer.textContent, /first recorded source/);
        assert.match(drawer.textContent, /can differ from where the visitor originally discovered the business/);
        assert.match(drawer.textContent, /still in progress/);
      }
      await click(drawer.querySelector('button[aria-label="Close ' + title + ' details"]'));
      assert.equal(document.activeElement, trigger);
      assert.equal(reads.length, count);
    }
  }
  for (const path of ["business-acquisition/", "change-requests/", "attention-queue/", "coverage/", "discovery-scores/", "business-attention/"]) {
    assert.equal(requests(path).length, 0, path);
  }
});

test("shared explanations preserve Operations, Community and Ecosystem report details", async () => {
  await mount();
  await tab("Operations");
  const onboarding=section("Merchant Onboarding");
  await click(onboarding.querySelector('[aria-label="About Merchant Onboarding"]'));
  let drawer=document.querySelector("dialog[open]");
  assert.match(drawer.textContent,/Overall SLA compliance uses classified outcomes/);
  assert.equal(drawer.querySelector("pre"), null);
  await click(drawer.querySelector('[aria-label="Close Merchant Onboarding details"]'));
  await click([...onboarding.querySelectorAll("button")].find((button) => button.textContent.includes("View breakdown")));
  drawer = document.querySelector("dialog[open]");
  assert.match(drawer.querySelector("h2").textContent, /Onboarding rejection breakdown — Exact Data/);
  assert.match(drawer.textContent, /Share of decisions/);
  assert.match(drawer.textContent, /Valid samples/);
  assert.match(drawer.textContent, /Applications submitted/);
  await click(drawer.querySelector('[aria-label="Close Onboarding rejection breakdown details"]'));
  await tab("Community & Trust");
  const community=section("Community Health");
  await click(community.querySelector('[aria-label="About Community Health"]'));
  drawer=document.querySelector("dialog[open]");
  assert.match(drawer.textContent,/Last updated/);
  assert.match(drawer.textContent,/still published today/);
  await click(drawer.querySelector('[aria-label="Close Community Health details"]'));
  await tab("Business Ecosystem");
  const geography = section("Geographic Distribution");
  await click(geography.querySelector('[aria-label="About Geographic Distribution"]'));
  drawer = document.querySelector("dialog[open]");
  assert.match(drawer.textContent, /approved Cebu City grid/);
  assert.equal(drawer.querySelector("pre"), null);
});

test("community report drawers retain exact buckets, sentiment and the complete specialty breakdown", async () => {
  initialEntries = ["/admin-panel/analytics?tab=community-trust"];
  overrides.set("/admin/analytics/specialty-support/", (report) => ({
    ...report,
    specialties: Array.from({ length: 7 }, (_, index) => ({
      specialty_id: index + 1,
      name: `Specialty ${index + 1}`,
      valid_vouches: 7 - index,
      distinct_supporters: 1,
      supported_businesses: 1,
    })),
  }));
  await mount();
  const community = section("Community Health");
  const specialty = section("Specialty Support");
  for (const report of [community, specialty]) {
    assert.equal(report.querySelector("table"), null);
    assert.equal(report.querySelector("details"), null);
  }
  const action = [...community.querySelectorAll("button")].find((button) => button.textContent.includes("View data"));
  action.focus();
  await click(action);
  let drawer = document.querySelector("dialog[open]");
  assert.match(drawer.textContent, /Bucket date/);
  assert.match(drawer.textContent, /Published reviews/);
  assert.match(drawer.textContent, /Sentiment details/);
  assert.match(drawer.textContent, /Excluded from denominator/);
  assert.match(drawer.textContent, /still published today/);
  assert.match(drawer.textContent, /Data reliability/);
  await click(drawer.querySelector('[aria-label="Close Community Health details"]'));
  assert.equal(document.activeElement, action);
  await click([...specialty.querySelectorAll("button")].find((button) => button.textContent.includes("View data")));
  drawer = document.querySelector("dialog[open]");
  assert.equal(drawer.querySelectorAll("tbody tr").length, 7);
  assert.match(drawer.textContent, /Specialty 7/);
  assert.match(drawer.textContent, /Valid endorsements/);
  assert.match(drawer.textContent, /Distinct supporters/);
  assert.match(drawer.textContent, /Supported businesses/);
  assert.match(drawer.textContent, /Selected dates do not filter/);
  assert.match(drawer.textContent, /must not be added together/);
  assert.doesNotMatch(drawer.textContent, /Reporting dates unavailable/);
});

test("platform growth presents only accounts and businesses while preserving comparisons, exact data and interval cache reuse", async () => {
  overrides.set("/admin/analytics/platform-growth/", (report) => ({
    ...report,
    activity: {
      ...report.activity,
      new_consumer_accounts: { value: 7, previous_value: 7, change: { value: 0, direction: "unchanged" } },
      new_businesses: { value: 1, previous_value: 4, change: { value: -3, direction: "down" } },
    },
  }));
  await mount();
  const growth = section("Platform Growth");
  assert.match(growth.textContent, /New accounts and businesses joining SugboGo/);
  assert.doesNotMatch(growth.textContent, /approvals/i);
  const summary = growth.querySelector("dl");
  assert.equal(summary.children.length, 2);
  assert.ok(summary.classList.contains("grid-cols-2"));
  assert.ok(summary.children[1].querySelector('svg[fill="currentColor"]'));
  assert.match(summary.children[0].textContent, /New accounts7No changePrevious period: 7/);
  assert.match(summary.children[1].textContent, /New businesses13 fewerPrevious period: 4/);
  assert.deepEqual([...growth.querySelectorAll('[data-series-type="bar"]')].map((bar) => bar.dataset.series), ["new_consumer_accounts", "new_businesses"]);
  assert.deepEqual([...growth.querySelector('[aria-label="Growth chart legend"]').querySelectorAll("li")].map((item) => item.textContent), ["Accounts", "Businesses"]);
  const rows = JSON.parse(growth.querySelector("[data-chart]").dataset.chart);
  assert.equal(rows[1].new_consumer_accounts, null);
  assert.equal(rows[2].new_consumer_accounts, 0);
  assert.equal(rows[0].newly_approved_businesses, 1);
  await click([...growth.querySelectorAll("button")].find((button) => button.textContent.includes("View data")));
  const drawer = document.querySelector("dialog[open]");
  assert.deepEqual([...drawer.querySelectorAll("th")].map((header) => header.textContent), ["Week starting / counted dates", "Accounts", "Businesses"]);
  assert.match(drawer.textContent, /Unavailable/);
  assert.doesNotMatch(drawer.textContent, /approvals/i);
  await click(drawer.querySelector('[aria-label="Close Platform Growth details"]'));
  await click(growth.querySelector('[aria-label="About Platform Growth"]'));
  assert.doesNotMatch(document.querySelector("dialog[open]").textContent, /first recorded business approvals|creation or approval date/);
  await click(document.querySelector('[aria-label="Close Platform Growth details"]'));
  await choose("Interval", "daily", growth);
  assert.equal(requests("platform-growth/").at(-1).params.interval, "daily");
  await choose("Interval", "weekly", growth);
  assert.equal(requests("platform-growth/").length, 2);
});

test("exact data offers a CSV download while About remains explanation only", async () => {
  await mount();
  const growth = section("Platform Growth");
  await click(growth.querySelector('[aria-label="About Platform Growth"]'));
  assert.equal(document.querySelector('dialog[open] [aria-label="Export Platform Growth CSV"]'), null);
  await click(document.querySelector('[aria-label="Close Platform Growth details"]'));
  await click([...growth.querySelectorAll("button")].find((button) => button.textContent.includes("View data")));
  const originalCreate = URL.createObjectURL;
  const originalClick = dom.window.HTMLAnchorElement.prototype.click;
  let blob;
  let filename;
  try {
    URL.createObjectURL = (value) => { blob = value; return "blob:analytics-export"; };
    dom.window.HTMLAnchorElement.prototype.click = function () { filename = this.download; };
    await click(document.querySelector('dialog[open] [aria-label="Export Platform Growth CSV"]'));
    assert.match(filename, /^platform-growth_\d{4}-\d{2}-\d{2}_to_\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = await blob.text();
    assert.match(csv, /Accounts/);
    assert.match(csv, /Unavailable/);
    assert.doesNotMatch(csv, /newly_approved_businesses|generated_at|partial_reasons/);
  } finally {
    URL.createObjectURL = originalCreate;
    dom.window.HTMLAnchorElement.prototype.click = originalClick;
  }
});

test("PDF export menu prints only the mounted tab and blocks the unsupported geographic map", async () => {
  await mount();
  const controls = container.querySelector('[aria-label="Analytics workspace controls"]');
  const trigger = container.querySelector('[aria-label="Analytics export: Export"]');
  assert.ok(trigger);
  assert.equal(controls.contains(trigger), false);
  await click(trigger);
  assert.match(container.querySelector('[role="menu"][aria-label="Analytics export"]').textContent, /Export current tab as PDF/);
  await act(async () => document.activeElement.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  assert.equal(document.activeElement, trigger);
  const originalAppend = document.body.append.bind(document.body);
  let printed = 0;
  const before = reads.length;
  document.body.append = (node) => {
    originalAppend(node);
    if (node.tagName === "IFRAME") {
      node.contentWindow.focus = () => {};
      node.contentWindow.print = () => {
        printed += 1;
        assert.match(node.contentDocument.body.textContent, /SugboGo Admin Analytics/);
        assert.doesNotMatch(node.contentDocument.body.textContent, /Merchant Onboarding/);
        node.contentWindow.dispatchEvent(new dom.window.Event("afterprint"));
      };
    }
  };
  try {
    await click(trigger);
    await click([...container.querySelectorAll('[role="menuitemradio"]')].find((button) => button.textContent.includes("Export current tab as PDF")));
    await until(() => printed === 1 && !container.querySelector('iframe'));
    assert.equal(reads.length, before);
  } finally {
    document.body.append = originalAppend;
  }
  await tab("Business Ecosystem");
  assert.equal(container.querySelector('[aria-label="Analytics export: Export"]').disabled, true);
  assert.doesNotMatch(container.textContent, /geographic map cannot be captured reliably/);
  const disabledExport = container.querySelector('[aria-label="Analytics PDF export unavailable"]');
  assert.equal(disabledExport.tabIndex, 0);
  assert.match(disabledExport.getAttribute("data-tooltip-content"), /geographic map cannot be captured reliably/);
  assert.ok(disabledExport.getAttribute("data-tooltip-id"));
});

test("platform growth keeps zero buckets when only operational approvals are nonzero", async () => {
  overrides.set("/admin/analytics/platform-growth/", (report) => ({
    ...report,
    activity: { ...report.activity, new_consumer_accounts: { value: 0 }, new_businesses: { value: 0 } },
    series: report.series.map((row) => ({ ...row, new_consumer_accounts: 0, new_businesses: 0, newly_approved_businesses: 99 })),
  }));
  await mount();
  const growth = section("Platform Growth");
  assert.match(growth.textContent, /No growth activity in this period/);
  assert.equal(JSON.parse(growth.querySelector("[data-chart]").dataset.chart).length, 3);
  assert.equal(growth.querySelectorAll('[data-series-type="bar"]').length, 2);
  assert.doesNotMatch(growth.textContent, /approvals/i);
});

test("platform growth tooltip retains counted dates, week progress and unknown values without approval labels", async () => {
  const { GrowthTooltip } = await server.ssrLoadModule("/src/features/admin-panel/analytics/sections/PlatformGrowthSection.jsx");
  const { growthCoverageDescription } = await server.ssrLoadModule("/src/features/admin-panel/analytics/utils/growthPresentation.js");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const date = "2026-10-26";
  const markup = renderToStaticMarkup(React.createElement(GrowthTooltip, {
    active: true,
    interval: "weekly",
    inProgressDate: date,
    payload: [{ payload: { date, start: "2026-10-25T16:00:00Z", end_exclusive: "2026-10-28T07:50:00Z", new_consumer_accounts: 0, new_businesses: null, newly_approved_businesses: 99 } }],
  }));
  assert.match(markup, /Counted/);
  assert.match(markup, /Week in progress/);
  assert.match(markup, /Accounts/);
  assert.match(markup, /Unavailable/);
  assert.doesNotMatch(markup, /approvals|99/i);
  assert.equal(growthCoverageDescription({ is_partial: true, partial_reasons: ["recorded_approval_history_only"] }), null);
  assert.match(growthCoverageDescription({ is_partial: true, partial_reasons: ["recorded_approval_history_only", "current_role_and_retained_rows"] }), /Past counts can change/);
  assert.match(growthCoverageDescription({ is_partial: true, partial_reasons: [] }), /additional reporting limitations/);
});

test("growth reports follow the requested order in the responsive grid", async () => {
  await mount();
  const growth=section("Platform Growth");
  const activity=section("Discovery Activity");
  const sources=section("First Profile Visit Source");
  const transportation = section("Transportation Planning");
  const topRow = growth.parentElement;
  const bottomRow = sources.parentElement;
  assert.deepEqual([...topRow.children], [growth, activity]);
  assert.deepEqual([...bottomRow.children], [sources, transportation]);
  assert.equal(topRow.nextElementSibling, bottomRow);
  assert.ok(topRow.classList.contains("grid-cols-1"));
  assert.ok(topRow.classList.contains("xl:grid-cols-2"));
  assert.ok(bottomRow.classList.contains("grid-cols-1"));
  assert.ok(bottomRow.classList.contains("xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"));
  await selectAccounts();
  assert.match(activity.textContent,/Participating Accounts/);
  assert.match(activity.textContent,/Accounts with recorded discovery activity during each interval/);
  for(const metric of ["profile_visits","impressions","saves"]) {
    await choose("Discovery metric",metric);
    assert.equal(activity.querySelector(`#discovery-trend-metrics-${metric}`).getAttribute("aria-selected"),"true");
    assert.equal(accountTrendButton().getAttribute("aria-selected"),"false");
  }
});

test("overview is removed and its endpoint remains dormant", async () => {
  await mount();
  assert.equal(section("Overview"),undefined);
  assert.equal(requests("").length,0);
  assert.equal(container.querySelector('[role="tabpanel"] h2').textContent,"Platform Growth");
});

test("discovery summaries are noninteractive and Activity Trend tabs support keyboard selection",async()=>{
  await mount();
  const report=section("Discovery Activity");
  const summary=report.querySelector('[aria-label="Recorded discovery summaries"]');
  assert.equal(summary.querySelectorAll("dd").length,3);
  assert.equal(summary.querySelectorAll("button").length,0);
  const tabs=report.querySelector('[aria-label="Activity Trend"][role="tablist"]');
  assert.deepEqual([...tabs.querySelectorAll("button")].map((node)=>node.textContent),["Visits","Impressions","Saves","Participating Accounts"]);
  await act(async()=>tabs.querySelector('[aria-selected="true"]').dispatchEvent(new dom.window.KeyboardEvent("keydown",{key:"End",bubbles:true})));
  await until(()=>client.isFetching() === 0);
  assert.equal(accountTrendButton().getAttribute("aria-selected"),"true");
  assert.match(report.textContent,/Distinct discovery participants by week/);
  assert.equal(document.activeElement,accountTrendButton());
  assert.ok(report.querySelector(`#${accountTrendButton().getAttribute("aria-controls")}`));
});
