import assert from "node:assert/strict";
import test from "node:test";
import { adminAllowed, localhostRedirect, reviewerName, sameOriginRequest } from "../app/admin/gate.ts";

const on = { MODUIEUM_ADMIN: "1" };
const headers = (values) => ({ get: (name) => values[name.toLowerCase()] ?? null });

test("admin is closed unless explicitly enabled", () => {
  assert.equal(adminAllowed("localhost:3000", {}), false);
  assert.equal(adminAllowed("localhost:3000", { MODUIEUM_ADMIN: "true" }), false);
  assert.equal(adminAllowed("localhost:3000", on), true);
});

test("admin only answers loopback hosts", () => {
  for (const host of ["localhost", "localhost:3000", "127.0.0.1:3000", "[::1]:3000"]) assert.equal(adminAllowed(host, on), true, host);
  for (const host of ["192.168.0.5:3000", "modumodu-jade.vercel.app", "localhost.evil.com", "evil.com:localhost", "", null, undefined])
    assert.equal(adminAllowed(host, on), false, String(host));
});

test("admin is always closed on Vercel even when enabled", () => {
  assert.equal(adminAllowed("localhost:3000", { ...on, VERCEL: "1" }), false);
  assert.equal(adminAllowed("localhost:3000", { ...on, VERCEL_ENV: "production" }), false);
});

test("cross-site and mismatched-origin posts are rejected", () => {
  assert.equal(sameOriginRequest(headers({ "sec-fetch-site": "same-origin", host: "localhost:3000" })), true);
  assert.equal(sameOriginRequest(headers({ "sec-fetch-site": "cross-site", host: "localhost:3000" })), false);
  assert.equal(sameOriginRequest(headers({ origin: "http://localhost:3000", host: "localhost:3000" })), true);
  assert.equal(sameOriginRequest(headers({ origin: "https://evil.com", host: "localhost:3000" })), false);
  assert.equal(sameOriginRequest(headers({ host: "localhost:3000" })), false);
  assert.equal(sameOriginRequest(headers({ origin: "not a url", host: "localhost:3000" })), false);
});

test("reviewer name is required and bounded", () => {
  assert.equal(reviewerName({}), null);
  assert.equal(reviewerName({ MODUIEUM_ADMIN_NAME: "  " }), null);
  assert.equal(reviewerName({ MODUIEUM_ADMIN_NAME: "x".repeat(61) }), null);
  assert.equal(reviewerName({ MODUIEUM_ADMIN_NAME: " Kim " }), "Kim");
});

test("IP-literal loopback visits are sent to localhost, which the map key accepts", () => {
  assert.equal(localhostRedirect("127.0.0.1:3000", "/admin/entry"), "http://localhost:3000/admin/entry");
  assert.equal(localhostRedirect("[::1]:3000", "/admin"), "http://localhost:3000/admin");
  assert.equal(localhostRedirect("127.0.0.1", "/admin"), "http://localhost/admin");
  for (const host of ["localhost:3000", "192.168.0.5:3000", "127.0.0.1.evil.com", "127.0.0.1:3000@evil.com", "", null])
    assert.equal(localhostRedirect(host, "/admin"), null, String(host));
});
