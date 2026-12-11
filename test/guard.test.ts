import { test } from "node:test";
import assert from "node:assert/strict";
import { hasApiToken, isAllowedRequest } from "../src/guard.ts";

test("same-origin browser and curl are allowed", () => {
  assert.ok(isAllowedRequest({ host: "localhost:3457", origin: "http://localhost:3457" }, 3457));
  assert.ok(isAllowedRequest({ host: "127.0.0.1:3457" }, 3457));
});

test("other websites and DNS rebinding are blocked", () => {
  assert.ok(!isAllowedRequest({ host: "localhost:3457", origin: "https://evil.example" }, 3457), "cross-site POST");
  assert.ok(!isAllowedRequest({ host: "evil.example:3457" }, 3457), "rebinding: foreign Host");
  assert.ok(!isAllowedRequest({ host: "localhost:9999" }, 3457));
  assert.ok(!isAllowedRequest({}, 3457));
});

test("the API needs the startup token", () => {
  const token = "s3cret-token";
  const url = (p: string) => new URL(p, "http://localhost");
  assert.ok(hasApiToken({ "x-lab-token": token }, url("/api/tickets"), token), "header");
  assert.ok(hasApiToken({}, url(`/api/events?token=${token}`), token), "query, event stream only");
  assert.ok(!hasApiToken({}, url(`/api/tickets?token=${token}`), token), "query on other routes");
  assert.ok(!hasApiToken({}, url("/api/tickets"), token), "missing");
  assert.ok(!hasApiToken({ "x-lab-token": "wrong" }, url("/api/tickets"), token), "wrong, different length");
  assert.ok(!hasApiToken({ "x-lab-token": "s3cret-tokeN" }, url("/api/tickets"), token), "wrong, same length");
  assert.ok(!hasApiToken({ "x-lab-token": "" }, url("/api/tickets"), token), "empty");
});
