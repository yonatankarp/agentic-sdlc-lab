import { test } from "node:test";
import assert from "node:assert/strict";
import { listUsers } from "../src/users.js";

const users = Array.from({ length: 45 }, (_, i) => ({ name: `user${String(44 - i).padStart(2, "0")}` }));

test("no options: the plain sorted array, as before", () => {
  const all = listUsers(users);
  assert.ok(Array.isArray(all));
  assert.equal(all.length, 45);
  assert.equal(all[0].name, "user00");
});
test("pages", () => {
  const p1 = listUsers(users, { page: 1 });
  assert.deepEqual([p1.page, p1.size, p1.total, p1.pages, p1.items.length], [1, 20, 45, 3, 20]);
  assert.equal(p1.items[0].name, "user00");
  const p3 = listUsers(users, { page: 3, size: 20 });
  assert.equal(p3.items.length, 5);
  assert.equal(p3.items[4].name, "user44");
  assert.equal(listUsers(users, { page: 9, size: 10 }).items.length, 0);
});
test("invalid options throw RangeError", () => {
  assert.throws(() => listUsers(users, { page: 0 }), RangeError);
  assert.throws(() => listUsers(users, { page: 1, size: 0 }), RangeError);
});
