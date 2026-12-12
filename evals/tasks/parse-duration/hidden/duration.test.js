import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDuration } from "../src/duration.js";

test("valid durations", () => {
  assert.equal(parseDuration("45s"), 45_000);
  assert.equal(parseDuration("1h30m"), 5_400_000);
  assert.equal(parseDuration("2d"), 172_800_000);
  assert.equal(parseDuration("1h 5m 10s"), 3_910_000);
  assert.equal(parseDuration("250ms"), 250);
  assert.equal(parseDuration("1m500ms"), 60_500);
});
test("invalid durations throw", () => {
  for (const bad of ["", "10", "5x", "-5s", "1h1h", "h", "1.5.2s"]) assert.throws(() => parseDuration(bad), Error, bad);
});
