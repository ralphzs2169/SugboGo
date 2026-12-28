import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import process from "node:process";
import React, { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import toast from "react-hot-toast";
import { createServer } from "vite";

const { JSDOM } = createRequire(resolve("../mobile/package.json"))("jsdom");
const originalToastError = toast.error;
const originalToastDismiss = toast.dismiss;
const originalTimezone = process.env.TZ;
const originalEvent = globalThis.Event;
const originalCustomEvent = globalThis.CustomEvent;
let server;
let dom;
let root;
let container;
let client;
let Page;
let useCreateAdmin;
let useUserStatusMutations;
let mutations;
let authStore;
let userQueryKeys;
let reads;
let posts;
let notifications;
let failedCounts;
let tableFailure;
let connectionFailure;
let postFailure;
let counts;
let pendingReads;
let targetStatus;
let targetRole;
let adminLimit;
let adminLimitFailure;
let patches;

before(async () => {
  process.env.TZ = "UTC";
  dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "http://localhost/admin-panel/users/all",
    pretendToBeVisual: true,
  });
  Object.assign(globalThis, {
    window: dom.window,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  server = await createServer({
    appType: "custom",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false },
    plugins: [{
      name: "user-management-transport",
      enforce: "pre",
      load(id) {
        if (id.replaceAll("\\", "/").endsWith("/shared/api/apiClient.js")) {
          return `export default {
            get: (...args) => globalThis.__usersGet(...args),
            post: (...args) => globalThis.__usersPost(...args),
            patch: (...args) => globalThis.__usersPatch(...args),
          };`;
        }
      },
    }],
  });
  const base = "/src/features/admin-panel/";
  ({ default: Page } = await server.ssrLoadModule(`${base}pages/Users.jsx`));
  ({ default: useCreateAdmin } = await server.ssrLoadModule(`${base}users/hooks/useCreateAdmin.js`));
  ({ default: useUserStatusMutations } = await server.ssrLoadModule(`${base}users/hooks/useUserStatusMutations.js`));
  ({ userQueryKeys } = await server.ssrLoadModule(`${base}users/hooks/userQueryKeys.js`));
  ({ useAuthStore: authStore } = await server.ssrLoadModule("/src/features/auth/storage/auth.store.js"));
});

beforeEach(async () => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  reads = [];
  posts = [];
  notifications = [];
  failedCounts = new Set();
  tableFailure = false;
  connectionFailure = false;
  postFailure = false;
  pendingReads = null;
  targetStatus = "disabled";
  targetRole = "merchant";
  adminLimit = { used: 2, limit: 3, minimum: 2, maximum: 5 };
  adminLimitFailure = false;
  patches = [];
  counts = { total: 30, active: 20, merchants: 7, suspended: 0 };
  authStore.setState({ user: { id: 1, role: "super_admin" } });
  toast.error = (...args) => notifications.push(args);
  toast.dismiss = () => {};
  globalThis.__usersPatch = async (url, payload) => {
    patches.push({ url, payload });
    adminLimit = { ...adminLimit, limit: payload.limit };
    return { data: { data: adminLimit } };
  };
  globalThis.__usersGet = async (url, { params } = {}) => {
    if (url === "/admin/users/admin-limit/") {
      if (adminLimitFailure) throw new Error("Admin limit unavailable");
      return { data: { data: adminLimit } };
    }
    assert.equal(url, "/admin/users/");
    reads.push({ ...params });

    if (pendingReads) {
      await new Promise((done) => pendingReads.push(done));
    }

    if (connectionFailure) {
      const error = new Error("Connection unavailable");
      error.response = { data: { code: "NETWORK_ERROR" } };
      throw error;
    }

    if (params.page_size === 1) {
      let key = "total";
      if (params.role === "merchant") key = "merchants";
      if (params.status === "active") key = "active";
      if (params.status === "suspended") key = "suspended";
      if (failedCounts.has(key)) throw new Error(`${key} count unavailable`);
      return { data: { data: { items: [], pagination: { total_items: counts[key] } } } };
    }

    if (tableFailure) throw new Error("Directory unavailable");
    return { data: { data: {
      items: [{
        id: 2,
        name: "Mara Merchant",
        email: "mara@example.com",
        role: targetRole,
        status: targetStatus,
        joined_at: "2026-11-04T16:30:00Z",
        invitation_resend_eligible: false,
      }],
      pagination: { total_items: 30, total_pages: 3 },
    } } };
  };
  globalThis.__usersPost = async (url, payload) => {
    posts.push({ url, payload });
    if (postFailure) throw new Error("Account change unavailable");
    return { data: { success: true, data: { id: 2, invitation_email_sent: true } } };
  };
  container = document.createElement("div");
  document.body.append(container);
  const { createRoot } = await import("react-dom/client");
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
});

after(async () => {
  toast.error = originalToastError;
  toast.dismiss = originalToastDismiss;
  globalThis.Event = originalEvent;
  globalThis.CustomEvent = originalCustomEvent;
  if (originalTimezone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimezone;
  await server?.close();
  dom.window.close();
  for (const key of [
    "window", "document", "HTMLElement", "Element", "Node",
    "requestAnimationFrame", "cancelAnimationFrame", "IS_REACT_ACT_ENVIRONMENT",
    "__usersGet", "__usersPost", "__usersPatch",
  ]) {
    delete globalThis[key];
  }
});

function MutationProbe() {
  const creation = useCreateAdmin();
  const status = useUserStatusMutations();
  React.useEffect(() => {
    mutations = { creation, status };
  }, [creation, status]);
  return null;
}

async function renderPage(route = "/admin-panel/users/all") {
  window.history.replaceState({}, "", route);
  await act(async () => root.render(
    React.createElement(QueryClientProvider, { client },
      React.createElement(MemoryRouter, { initialEntries: [route] },
        React.createElement(Page),
        React.createElement(MutationProbe))),
  ));
}

async function until(predicate) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await act(async () => new Promise((done) => setTimeout(done, 10)));
  }
  assert.fail("User Management did not reach the expected state");
}

function card(title) {
  return [...container.querySelectorAll("h3")]
    .find((heading) => heading.textContent === title)?.closest(".relative.flex");
}

function button(label, scope = document) {
  const result = [...scope.querySelectorAll("button")]
    .find((item) => item.textContent.trim() === label || item.getAttribute("aria-label") === label);
  assert.ok(result, `Missing button: ${label}`);
  return result;
}

async function click(element) {
  await act(async () => element.click());
}

test("overview skeletons resolve independently of directory filters and preserve table controls", async () => {
  pendingReads = [];
  await renderPage("/admin-panel/users/all?search=mara&role=merchant&status=active&page=2&sort=-joined_at");
  assert.equal(container.querySelectorAll('[role="status"]').length, 4);
  assert.deepEqual(
    reads.filter((params) => params.page_size === 1),
    [
      { page: 1, page_size: 1 },
      { status: "active", page: 1, page_size: 1 },
      { role: "merchant", page: 1, page_size: 1 },
      { status: "suspended", page: 1, page_size: 1 },
    ],
  );
  assert.deepEqual(reads.find((params) => params.page_size === 10), {
    search: "mara",
    role: "merchant",
    status: "active",
    ordering: "-joined_at",
    page: 2,
    page_size: 10,
  });
  const finish = pendingReads;
  pendingReads = null;
  await act(async () => finish.forEach((done) => done()));
  await until(() => Boolean(card("Suspended Users")));
  assert.equal(document.title, "User Management | SugboGo Admin");
  assert.equal(container.querySelector("h1").textContent, "User Management");
  assert.match(container.textContent, /User Overview/);
  assert.match(
    container
      .querySelector('button[aria-label="About User Overview"]')
      .getAttribute("data-tooltip-content"),
    /Current account status and assigned roles/,
  );
  assert.match(card("Merchants").textContent, /Merchant accounts · all statuses/);
  assert.ok(container.querySelector('table[aria-label="All users"]'));
  for (const [title, value] of [
    ["Total Users", "30"], ["Active Users", "20"], ["Merchants", "7"], ["Suspended Users", "0"],
  ]) {
    assert.equal(card(title).querySelector(".text-3xl").textContent, value);
  }
  assert.deepEqual(
    [...container.querySelectorAll("thead th")].map((cell) => cell.textContent.trim()),
    ["No.", "User", "Email", "Role", "Status", "Date Joined", "Actions"],
  );
  const row = container.querySelector("tbody tr");
  assert.equal(row.querySelector("td").textContent, "11");
  assert.match(row.textContent, /Nov 5, 2026/);
  assert.ok(button("Rows: 10"));
  assert.ok(button("Add Admin"));
  assert.match(container.textContent, /11–20.*30/);
});

test("count and directory failures retain independent data and retry only their own requests", async () => {
  failedCounts.add("active");
  tableFailure = true;
  await renderPage();
  await until(() => container.textContent.includes("Unable to load user counts"));
  assert.equal(card("Total Users").querySelector(".text-3xl").textContent, "30");
  assert.equal(card("Suspended Users").querySelector(".text-3xl").textContent, "0");
  assert.match(card("Active Users").textContent, /Unavailable/);
  assert.match(container.textContent, /Unable to load users/);
  assert.equal(notifications.length, 0);

  failedCounts.clear();
  reads.length = 0;
  await click(button("Retry user counts"));
  await until(() => card("Active Users").textContent.includes("20"));
  assert.deepEqual(reads, [{ status: "active", page: 1, page_size: 1 }]);
  assert.match(container.textContent, /Unable to load users/);

  tableFailure = false;
  reads.length = 0;
  const tableError = [...container.querySelectorAll('[role="alert"]')]
    .find((element) => element.textContent.includes("Unable to load users"));
  await click(button("Try Again", tableError));
  await until(() => container.textContent.includes("Mara Merchant"));
  assert.equal(reads.length, 1);
  assert.equal(reads[0].page_size, 10);
});

test("failed count refresh keeps the last value and supports targeted recovery", async () => {
  await renderPage();
  await until(() => Boolean(card("Merchants")));
  failedCounts.add("merchants");
  await act(async () => client.invalidateQueries({ queryKey: userQueryKeys.lists() }));
  await until(() => container.textContent.includes("Showing previously loaded data"));
  assert.equal(card("Merchants").querySelector(".text-3xl").textContent, "7");
  assert.match(container.textContent, /Showing previously loaded data/);
  assert.match(container.textContent, /Mara Merchant/);
  failedCounts.clear();
  counts.merchants = 8;
  reads.length = 0;
  await click(button("Retry user counts"));
  await until(() => card("Merchants")?.querySelector(".text-3xl").textContent === "8");
  assert.deepEqual(reads, [{ role: "merchant", page: 1, page_size: 1 }]);
});

test("a connection failure across the overview and directory has one retry", async () => {
  connectionFailure = true;
  await renderPage();
  await until(() => button("Retry failed requests"));
  assert.match(container.textContent, /Unable to reach SugboGo/);
  assert.match(card("Total Users").textContent, /Unavailable/);
  const retryLabels = [...container.querySelectorAll("button")].map((item) => item.textContent);
  assert.ok(!retryLabels.includes("Retry user counts"));
  assert.ok(!retryLabels.includes("Try Again"));
  assert.equal(notifications.length, 0);

  connectionFailure = false;
  reads.length = 0;
  await click(button("Retry failed requests"));
  await until(() => container.textContent.includes("Mara Merchant"));
  assert.deepEqual(
    reads.map((params) => params.page_size).sort((left, right) => left - right),
    [1, 1, 1, 1, 10],
  );
  assert.doesNotMatch(container.textContent, /Retry failed requests/);
});

test("directory refresh failure keeps the current rows and retries only the directory", async () => {
  await renderPage();
  await until(() => container.textContent.includes("Mara Merchant"));
  tableFailure = true;
  await act(async () => client.invalidateQueries({ queryKey: userQueryKeys.lists() }));
  await until(() => container.textContent.includes("Showing previously loaded data"));
  assert.match(container.querySelector("tbody").textContent, /Mara Merchant/);
  assert.doesNotMatch(container.textContent, /Retry user counts/);
  assert.equal(notifications.length, 0);

  tableFailure = false;
  reads.length = 0;
  await click(button("Retry"));
  await until(() => !container.textContent.includes("Showing previously loaded data"));
  assert.equal(reads.length, 1);
  assert.equal(reads[0].page_size, 10);
});

test("Admin creation and both status mutations refresh mounted overview counts", async () => {
  await renderPage();
  await until(() => Boolean(card("Total Users")));
  const actions = [
    () => mutations.creation.createAdmin({ first_name: "New", last_name: "Admin", email: "new@example.com" }),
    () => mutations.status.suspend({ userId: 2, reason: "Policy violation" }),
    () => mutations.status.reactivate({ userId: 2 }),
  ];
  for (const action of actions) {
    counts.total += 1;
    reads.length = 0;
    await act(async () => action());
    await until(() => card("Total Users")?.querySelector(".text-3xl").textContent === String(counts.total));
    assert.equal(reads.filter((params) => params.page_size === 1).length, 4);
  }
  assert.deepEqual(posts.map((post) => post.url), [
    "/admin/users/create-admin/", "/admin/users/2/suspend/", "/admin/users/2/reactivate/",
  ]);
});

test("rejected reactivation stays open for retry without an unhandled promise", async () => {
  postFailure = true;
  await renderPage();
  await until(() => container.textContent.includes("Mara Merchant"));
  await click(button("Actions for Mara Merchant"));
  await click(button("Reactivate User"));
  await click(button("Reactivate User", container.querySelector('[role="dialog"]')));
  await until(() => notifications.some(([message]) => message.includes("Unable to reactivate")));
  assert.ok(container.querySelector('[role="dialog"]'));
  postFailure = false;
  await click(button("Reactivate User", container.querySelector('[role="dialog"]')));
  await until(() => !container.querySelector('[role="dialog"]'));
  assert.equal(posts.length, 2);
});

test("rejected suspension retains its reason and correct business wording for retry", async () => {
  targetStatus = "active";
  postFailure = true;
  await renderPage();
  await until(() => container.textContent.includes("Mara Merchant"));
  await click(button("Actions for Mara Merchant"));
  await click(button("Suspend User"));
  const dialog = container.querySelector('[role="dialog"]');
  assert.match(dialog.textContent, /Linked businesses retain their existing status/);
  const reason = dialog.querySelector("textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set.call(reason, "Policy violation");
    reason.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await act(async () => dialog.querySelector("form").dispatchEvent(
    new dom.window.Event("submit", { bubbles: true, cancelable: true }),
  ));
  await until(() => notifications.some(([message]) => message.includes("Unable to suspend")));
  assert.equal(reason.value, "Policy violation");
  postFailure = false;
  await act(async () => dialog.querySelector("form").dispatchEvent(
    new dom.window.Event("submit", { bubbles: true, cancelable: true }),
  ));
  await until(() => !container.querySelector('[role="dialog"]'));
  assert.equal(posts.length, 2);
  assert.equal(posts[1].payload.reason, "Policy violation");
});

test("Super Admins see seat usage and change the limit within the system maximum", async () => {
  await renderPage();
  await until(() => container.textContent.includes("Admin seats: 2 of 3"));
  assert.equal(button("Add Admin").disabled, false);
  await click(button("Change limit"));
  const dialog = container.querySelector('[role="dialog"]');
  assert.match(dialog.textContent, /The system maximum is 5/);
  assert.match(
    dialog.textContent,
    /2 seats are in use, so the limit cannot go below 2\. Invited, active, and suspended Admins each use a seat\. Super Admins don't use a seat\./,
  );
  const select = dialog.querySelector("select");
  assert.deepEqual([...select.options].map((option) => option.value), ["2", "3", "4", "5"]);
  assert.equal(select.value, "3");
  assert.equal(button("Save Limit").disabled, true);
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, "value").set.call(select, "4");
    select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  await act(async () => dialog.querySelector("form").dispatchEvent(
    new dom.window.Event("submit", { bubbles: true, cancelable: true }),
  ));
  await until(() => container.textContent.includes("Admin seats: 2 of 4"));
  assert.equal(container.querySelector('[role="dialog"]'), null);
  assert.deepEqual(patches, [{ url: "/admin/users/admin-limit/", payload: { limit: 4 } }]);
});

test("a full limit disables Add Admin and explains why", async (context) => {
  // The disabled-button tooltip dispatches a browser event when it mounts.
  const originalEvent = globalThis.CustomEvent;
  globalThis.CustomEvent = dom.window.CustomEvent;
  context.after(() => { globalThis.CustomEvent = originalEvent; });
  adminLimit = { used: 3, limit: 3, minimum: 3, maximum: 5 };
  await renderPage();
  await until(() => container.textContent.includes("Admin seats: 3 of 3"));
  assert.equal(button("Add Admin").disabled, true);
  assert.match(container.textContent, /Free a seat or raise the limit before adding an Admin/);
});

test("Admins do not see seat controls and a failed seat request can be retried", async () => {
  authStore.setState({ user: { id: 1, role: "admin" } });
  await renderPage();
  await until(() => container.textContent.includes("Mara Merchant"));
  assert.doesNotMatch(container.textContent, /Admin seats|Change limit|Add Admin/);

  adminLimitFailure = true;
  await act(async () => authStore.setState({ user: { id: 1, role: "super_admin" } }));
  await until(() => container.textContent.includes("Unable to load Admin seats"));
  assert.equal(button("Add Admin").disabled, false);
  adminLimitFailure = false;
  await click(button("Retry Admin seats"));
  await until(() => container.textContent.includes("Admin seats: 2 of 3"));
});

async function change(element, value) {
  const prototype = element.tagName === "SELECT"
    ? dom.window.HTMLSelectElement.prototype
    : dom.window.HTMLTextAreaElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, value);
    element.dispatchEvent(new dom.window.Event(
      element.tagName === "SELECT" ? "change" : "input",
      { bubbles: true },
    ));
  });
}

async function openTargetAction(label) {
  await renderPage();
  await until(() => container.textContent.includes("Mara Merchant"));
  await click(button("Actions for Mara Merchant"));
  await click(button(label));
  return container.querySelector('[role="dialog"]');
}

test("removing an Admin explains the effects and requires a note for Other", async () => {
  targetRole = "admin";
  targetStatus = "active";
  const dialog = await openTargetAction("Remove Admin Access");
  assert.match(dialog.textContent, /signed out and their password stops working/);
  assert.match(dialog.textContent, /account and past actions stay on record/);
  const submit = button("Remove Admin Access", dialog);
  assert.equal(submit.disabled, true);
  await change(dialog.querySelector("select"), "other");
  assert.equal(submit.disabled, true);
  await change(dialog.querySelector("textarea"), " Moved teams. ");
  assert.equal(submit.disabled, false);
  adminLimit = { ...adminLimit, used: 1 };
  await act(async () => dialog.querySelector("form").dispatchEvent(
    new dom.window.Event("submit", { bubbles: true, cancelable: true }),
  ));
  await until(() => !container.querySelector('[role="dialog"]'));
  assert.deepEqual(posts, [{
    url: "/admin/users/2/remove-admin-access/",
    payload: { reason: "other", note: "Moved teams." },
  }]);
  await until(() => container.textContent.includes("Admin seats: 1 of 3"));
});

test("cancelling an invitation asks for confirmation", async () => {
  targetRole = "admin";
  targetStatus = "pending";
  const dialog = await openTargetAction("Cancel Invitation");
  assert.match(dialog.textContent, /invitation email will stop working/);
  assert.equal(posts.length, 0);
  await click(button("Cancel Invitation", dialog));
  await until(() => !container.querySelector('[role="dialog"]'));
  assert.equal(posts[0].url, "/admin/users/2/cancel-invitation/");
});

test("restoring an Admin says that a new invitation will be sent", async () => {
  targetRole = "admin";
  const dialog = await openTargetAction("Restore Admin");
  assert.match(dialog.textContent, /A new invitation will be sent/);
  assert.match(dialog.textContent, /uses one Admin seat/);
});

test("suspending an Admin is described as temporary", async () => {
  targetRole = "admin";
  targetStatus = "active";
  const dialog = await openTargetAction("Suspend User");
  assert.match(dialog.textContent, /Suspension is for temporary cases/);
  assert.match(dialog.textContent, /use Remove Admin Access instead/);
});
