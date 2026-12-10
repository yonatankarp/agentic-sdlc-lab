import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decide, isInside } from "../src/permissions.ts";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lab-perm-")));
const wt = path.join(root, "wt");
fs.mkdirSync(path.join(wt, "src"), { recursive: true });
fs.writeFileSync(path.join(wt, "src", "a.ts"), "");
fs.symlinkSync(os.homedir(), path.join(wt, "home-link"));

test("paths inside the worktree are inside", () => {
  assert.ok(isInside("src/a.ts", wt));
  assert.ok(isInside(path.join(wt, "src", "a.ts"), wt));
  assert.ok(isInside(path.join(wt, "src", "new", "file.ts"), wt), "files that don't exist yet");
  assert.ok(isInside(wt, wt));
});

test("escapes are outside", () => {
  assert.ok(!isInside("../outside.txt", wt));
  assert.ok(!isInside("/etc/passwd", wt));
  assert.ok(!isInside("home-link/.ssh/id_rsa", wt), "symlink pointing out");
  assert.ok(!isInside(path.join(root, "wt-sibling", "x"), wt), "sibling with a shared prefix");
});

test("decide: file tools in the worktree run, everything else asks", () => {
  assert.equal(decide("Edit", { file_path: "src/a.ts" }, wt), "allow");
  assert.equal(decide("Write", { file_path: path.join(wt, "new.ts") }, wt), "allow");
  assert.equal(decide("Grep", { pattern: "x" }, wt), "allow");
  assert.equal(decide("Read", { file_path: "/etc/hosts" }, wt), "ask");
  assert.equal(decide("Write", {}, wt), "ask");
  assert.equal(decide("Bash", { command: "ls" }, wt), "ask");
  assert.equal(decide("AskUserQuestion", { questions: [] }, wt), "ask");
  assert.equal(decide("WebFetch", { url: "https://example.com" }, wt), "ask");
});
