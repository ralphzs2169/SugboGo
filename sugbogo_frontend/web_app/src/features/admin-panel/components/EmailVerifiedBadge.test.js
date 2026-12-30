import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

let server;
let Contact;
let Identity;

before(async () => {
  server = await createServer({
    appType: "custom",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false },
    plugins: [
      {
        name: "email-badge-fixtures",
        enforce: "pre",
        load(id) {
          if (id.replaceAll("\\", "/").endsWith("/Tooltip.jsx")) {
            return "export default ({children}) => children";
          }
        },
      },
    ],
  });
  const base = "/src/features/admin-panel/";
  ({ default: Contact } = await server.ssrLoadModule(
    base + "businesses/components/business-detail/BusinessContactPreview.jsx",
  ));
  ({ default: Identity } = await server.ssrLoadModule(
    base +
      "business-applications/components/review/BusinessIdentityReview.jsx",
  ));
});
after(() => server?.close());

const text = (element) =>
  renderToStaticMarkup(element).replaceAll(/<[^>]+>/g, " ");

test("Business Details shows whether the email is verified", () => {
  const show = (emailVerified) =>
    text(
      React.createElement(Contact, { email: "shop@example.com", emailVerified }),
    );
  assert.match(show(true), /shop@example\.com\s+Verified/);
  assert.match(show(false), /shop@example\.com\s+Not verified/);
});

test("Application review shows the state, and none without an email", () => {
  const show = (identity) => text(React.createElement(Identity, { identity }));
  assert.match(
    show({ business_email: "a@example.com", business_email_verified: true }),
    /a@example\.com\s+Verified/,
  );
  assert.match(
    show({ business_email: "a@example.com", business_email_verified: false }),
    /Not verified/,
  );
  assert.doesNotMatch(show({ business_email: null }), /erified/);
});
