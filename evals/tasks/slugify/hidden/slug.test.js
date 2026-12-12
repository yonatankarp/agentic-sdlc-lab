import { test } from "node:test";
import assert from "node:assert/strict";
import { slugify } from "../src/slug.js";

test("slugify", () => {
  assert.equal(slugify("Héllo, World!"), "hello-world");
  assert.equal(slugify("  Already-a-slug  "), "already-a-slug");
  assert.equal(slugify("Crème brûlée 2.0"), "creme-brulee-2-0");
  assert.equal(slugify("a -- b"), "a-b");
  assert.equal(slugify("!!!"), "");
  assert.equal(slugify(""), "");
});
