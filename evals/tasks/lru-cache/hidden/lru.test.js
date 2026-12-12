import { test } from "node:test";
import assert from "node:assert/strict";
import { LruCache } from "../src/lru.js";

test("evicts the least recently used", () => {
  const c = new LruCache(2);
  c.set("a", 1);
  c.set("b", 2);
  assert.equal(c.get("a"), 1); // a is now newer than b
  c.set("c", 3);
  assert.equal(c.get("b"), undefined);
  assert.equal(c.get("a"), 1);
  assert.equal(c.get("c"), 3);
  assert.equal(c.size, 2);
});
test("set on an existing key updates and refreshes it", () => {
  const c = new LruCache(2);
  c.set("a", 1);
  c.set("b", 2);
  c.set("a", 10);
  c.set("c", 3);
  assert.equal(c.get("a"), 10);
  assert.equal(c.get("b"), undefined);
});
test("capacity below 1 throws", () => {
  assert.throws(() => new LruCache(0));
});
