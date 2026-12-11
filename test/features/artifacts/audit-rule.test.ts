import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decide as core } from "../../../src/core/permissions.ts";
import { writesAudit } from "../../../src/features/artifacts/index.ts";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lab-perm-")));
const wt = path.join(root, "wt");
fs.mkdirSync(path.join(wt, "src"), { recursive: true });
fs.writeFileSync(path.join(wt, "src", "a.ts"), "");
fs.symlinkSync(os.homedir(), path.join(wt, "home-link"));

test("the agent can read the audit artifacts but writing them asks (the artifacts feature's rule, then the core's)", () => {
  const decide = (tool: string, input: Record<string, unknown>, wt: string) => (writesAudit(tool, input, wt) ? "ask" : core(tool, input, wt));
  assert.equal(decide("Read", { file_path: "docs/agentic/2026-12-11-t-1/plan.md" }, wt), "allow");
  assert.equal(decide("Write", { file_path: "docs/agentic/2026-12-11-t-1/plan.md" }, wt), "ask");
  assert.equal(decide("Edit", { file_path: path.join(wt, "docs/agentic/x.md") }, wt), "ask");
  assert.equal(decide("Write", { file_path: "docs/AGENTIC/x.md" }, wt), "ask", "case-insensitive file system");
  assert.equal(decide("Write", { file_path: "docs/agentic" }, wt), "ask");
  assert.equal(decide("Write", { file_path: "docs/agentic-notes/x.md" }, wt), "allow", "a similar name is not the folder");
});
