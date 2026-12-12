import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { installCommand, installDeps } from "../../../src/features/tickets/deps.ts";

const repo = (files: string[]) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-deps-"));
  for (const f of files) fs.writeFileSync(path.join(dir, f), f === "package.json" ? '{"name":"x","version":"1.0.0"}' : "");
  return dir;
};

test("the lockfile picks the package manager; scripts off; nothing without a lockfile or when installed", () => {
  assert.deepEqual(installCommand(repo(["package.json", "package-lock.json"])), ["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"]);
  assert.equal(installCommand(repo(["package.json", "pnpm-lock.yaml"]))?.[0], "pnpm");
  assert.equal(installCommand(repo(["package.json", "yarn.lock"]))?.[0], "yarn");
  assert.equal(installCommand(repo(["package.json", "bun.lock"]))?.[0], "bun");
  assert.ok(installCommand(repo(["package.json", "yarn.lock"]))!.includes("--ignore-scripts"));
  assert.equal(installCommand(repo(["package.json"])), null, "no lockfile: no way to install what the repo pinned");
  assert.equal(installCommand(repo(["build.gradle"])), null);
  const done = repo(["package.json", "package-lock.json"]);
  fs.mkdirSync(path.join(done, "node_modules"));
  assert.equal(installCommand(done), null);
});

test("npm ci installs into the worktree; a missing tool says so", async () => {
  // A dependency from a folder: no network needed.
  const dir = repo([]);
  fs.mkdirSync(path.join(dir, "dep"));
  fs.writeFileSync(path.join(dir, "dep", "package.json"), '{"name":"dep","version":"1.0.0"}');
  fs.writeFileSync(path.join(dir, "package.json"), '{"name":"x","version":"1.0.0","dependencies":{"dep":"file:dep"}}');
  execFileSync("npm", ["install", "--package-lock-only", "--offline", "--no-audit", "--no-fund"], { cwd: dir, stdio: "pipe", shell: process.platform === "win32" });
  await installDeps(dir, installCommand(dir)!);
  assert.ok(fs.existsSync(path.join(dir, "node_modules", "dep", "package.json")));
  await assert.rejects(installDeps(dir, ["no-such-package-manager", "install"]), /isn't installed/);
});
