import { test } from "node:test";
import assert from "node:assert/strict";
import { add, mul } from "../src/math.js";

test("add sums", () => {
  assert.equal(add(2, 3), 5);
  assert.equal(add(-1, 1), 0);
  assert.equal(add(0, 0), 0);
  assert.equal(add(-2, -3), -5);
});
test("mul is untouched", () => assert.equal(mul(3, 4), 12));
