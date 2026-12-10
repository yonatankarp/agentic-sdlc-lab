import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowedRequest } from "../src/guard.ts";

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
