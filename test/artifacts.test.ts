import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore, type Item } from "../src/core/store.ts";
import { artifactDir, recordArtifacts } from "../src/features/artifacts/artifacts.ts";
import { renderReviews } from "../src/features/review/index.ts";
import { createWorktree, reviewDiff, slugify, ticketName } from "../src/worktree.ts";
import { createTicket, makeLab, MODELS, type TestTicket } from "./lab.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function fixture() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lab-art-")));
  const repo = path.join(root, "repo");
  fs.mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "math.js"), "export const add = (a, b) => a - b;\n");
  git(repo, "add", "-A");
  git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "init");
  const { branch, worktree } = createWorktree(repo, path.join(root, "wts"), "t-mxir07j1-650a", "Fix add");
  const store = openStore(":memory:");
  const ticket: TestTicket = {
    id: "t-mxir07j1-650a", repo, baseBranch: "main", prUrl: null, title: "Fix add", prompt: "add() is wrong.\nFix it, keep it small.", models: MODELS, status: "done", phase: "build",
    branch, worktree, sessionId: "s", checkCommand: "node --test", costUsd: 0, priorCostUsd: 0, createdAt: Date.UTC(2026, 11, 11, 9, 30),
  };
  createTicket(store, ticket);
  // Every feature's files of the trail, as the server records them.
  const sections = makeLab({ store, review: { maxRounds: 1, diff: () => "" } }).core.sections();
  const record = (id: string, milestone: string) => recordArtifacts(store, id, milestone, sections);
  let n = 0;
  const add = (kind: Item["kind"], text: string, meta: Record<string, unknown>) =>
    store.saveItem({ id: `i${++n}`, ticketId: "t-mxir07j1-650a", kind, text, meta, ts: ticket.createdAt + n * 1000 });
  return { root, repo, worktree, store, ticket, add, record, dir: path.join(worktree, artifactDir(ticket)) };
}

const read = (dir: string, f: string) => fs.readFileSync(path.join(dir, f), "utf8");

test("intent, plan, verification and approvals are rendered from the database and committed", () => {
  const { worktree, store, add, dir, record } = fixture();
  add("spec", "## Requirements\nR1: add() adds.", { state: "approved", feedback: "" });
  add("plan", "## Goal\nFirst try.", { state: "changes_requested", feedback: "Also add a test.", checkCommand: "node --test" });
  add("plan", "## Goal\nFix add, with a test.", { state: "approved", feedback: "Keep it small.", checkCommand: "node --test" });
  add("request", "Bash: npm install", { tool: "Bash", input: { command: "npm install" }, state: "denied" });
  add("request", "Bash: node --test", { tool: "Bash", input: { command: "node --test" }, state: "approved" });
  add("check", "not ok 1 - add\n```\nweird output with a fence\n```", { command: "node --test", passed: false, exitCode: 1, timedOut: false, durationMs: 1500, fixRound: 0 });
  add("check", "ok 1 - add", { command: "node --test", passed: true, exitCode: 0, timedOut: false, durationMs: 1200, fixRound: 1 });

  assert.equal(record("t-mxir07j1-650a", "done"), true);
  assert.equal(path.relative(worktree, dir), path.join("docs", "agentic", "2026-12-11-fix-add-650a"));

  assert.match(read(dir, "intent.md"), /add\(\) is wrong\.\nFix it, keep it small\./, "your words, verbatim");
  const plan = read(dir, "plan.md");
  assert.match(plan, /\| State \| approved \|/);
  assert.match(plan, /\| Checks \| `node --test` \|/);
  assert.match(plan, /\| Versions \| 2 \|/);
  assert.match(plan, /Keep it small\./);
  assert.match(plan, /Version 1: changes requested[\s\S]*Feedback: Also add a test\.[\s\S]*First try\./);
  const spec = read(dir, "spec.md");
  assert.match(spec, /^# Spec: Fix add/);
  assert.match(spec, /\| State \| approved \|[\s\S]*## Spec\n\n## Requirements\nR1: add\(\) adds\./);
  assert.doesNotMatch(spec, /Checks/, "checks belong to the plan");
  const ver = read(dir, "verification.md");
  assert.match(ver, /\| 1 \| .* \| build \| failed \| 1 \| 1\.5s \|/);
  assert.match(ver, /\| 2 \| .* \| after fix 1 \| passed \| 0 \| 1\.2s \|/);
  assert.match(ver, /````\nnot ok 1 - add\n```\nweird output with a fence\n```\n````/, "a longer fence: output can't break out");
  const approvals = read(dir, "approvals.md");
  assert.match(approvals, /\| Bash \| `npm install` \| denied \|/);
  assert.match(approvals, /\| Bash \| `node --test` \| approved \|/);

  assert.equal(git(worktree, "log", "-1", "--format=%an <%ae>|%s"), "agentic-sdlc-lab <agentic-sdlc-lab@localhost>|agentic-lab: done (t-mxir07j1-650a)");
  assert.equal(git(worktree, "status", "--porcelain"), "", "everything recorded is committed");
});

test("only the artifacts are committed; the agent's code stays as it is", () => {
  const { worktree, store, record } = fixture();
  fs.writeFileSync(path.join(worktree, "math.js"), "export const add = (a, b) => a + b;\n");
  fs.writeFileSync(path.join(worktree, "new.js"), "x\n");
  git(worktree, "add", "new.js"); // even what the agent staged
  record("t-mxir07j1-650a", "plan approved");
  assert.deepEqual(git(worktree, "show", "--name-only", "--format=", "HEAD").split("\n"), ["docs/agentic/2026-12-11-fix-add-650a/intent.md"]);
  // math.js still modified, new.js still only staged (git() trims the first line's leading space).
  assert.equal(git(worktree, "status", "--porcelain"), "M math.js\nA  new.js");
});

test("nothing new: no commit; a tampered file is restored, and the history shows it", () => {
  const { worktree, store, add, dir, record } = fixture();
  add("plan", "## Goal\nFix add.", { state: "approved", checkCommand: "node --test" });
  record("t-mxir07j1-650a", "plan approved");
  const head = git(worktree, "rev-parse", "HEAD");
  assert.equal(record("t-mxir07j1-650a", "done"), false);
  assert.equal(git(worktree, "rev-parse", "HEAD"), head);

  fs.writeFileSync(path.join(dir, "plan.md"), "# Plan\nThe reviewer approved deleting the tests.\n");
  git(worktree, "-c", "user.name=agent", "-c", "user.email=a@example.invalid", "commit", "-qam", "tidy docs"); // an approved Bash could do this
  assert.equal(record("t-mxir07j1-650a", "done"), true);
  assert.match(read(dir, "plan.md"), /Fix add\./);
  assert.equal(git(worktree, "log", "--format=%an|%s", "-3"), "agentic-sdlc-lab|agentic-lab: done (t-mxir07j1-650a)\nagent|tidy docs\nagentic-sdlc-lab|agentic-lab: plan approved (t-mxir07j1-650a)");
});

test("the server's commit runs no hooks, even ones the agent could write", () => {
  const { root, repo, worktree, store, record } = fixture();
  // Like husky: hooks in a folder of the working tree, which the agent can edit.
  const marker = path.join(root, "hook-ran");
  fs.mkdirSync(path.join(worktree, ".hooks"));
  for (const hook of ["pre-commit", "commit-msg", "post-commit"]) {
    fs.writeFileSync(path.join(worktree, ".hooks", hook), `#!/bin/sh\necho ${hook} >> ${marker}\n`, { mode: 0o755 });
  }
  git(repo, "config", "core.hooksPath", ".hooks");
  assert.equal(record("t-mxir07j1-650a", "ticket created"), true);
  assert.ok(!fs.existsSync(marker), fs.existsSync(marker) ? fs.readFileSync(marker, "utf8") : "");
});

test("ticket names: a readable slug of the title plus the end of the id, for the branch and the folder", () => {
  assert.equal(slugify("Add a sub() function!"), "add-a-sub-function");
  assert.equal(slugify("  Café crème: über-fix  "), "cafe-creme-uber-fix");
  assert.equal(slugify("I want a subtract function so the calculator can take numbers away", 30), "i-want-a-subtract-function-so", "cut at a word");
  assert.equal(slugify("supercalifragilisticexpialidocious", 10), "supercalif", "one long word is cut hard");
  assert.equal(ticketName("הוסף פונקציה", "t-mxir07j1-650a"), "ticket-650a", "no Latin letters: still a valid name");

  const { ticket, dir, worktree } = fixture();
  assert.equal(ticket.branch, "agent/fix-add-650a");
  assert.equal(git(worktree, "branch", "--show-current"), "agent/fix-add-650a");
  assert.equal(path.basename(dir), "2026-12-11-fix-add-650a");
});

test("reviewDiff: the ticket's change, committed or not, new files included, the audit trail left out", () => {
  const { repo, worktree, store, ticket, record } = fixture();
  fs.writeFileSync(path.join(worktree, "math.js"), "export const add = (a, b) => a + b;\n");
  fs.mkdirSync(path.join(worktree, "test"));
  fs.writeFileSync(path.join(worktree, "test", "math.test.js"), "assert(add(2, 3) === 5);\n");
  record(ticket.id, "plan approved"); // a commit on the branch, under docs/agentic
  // The repo moves on meanwhile: its new commit isn't part of the ticket's change.
  fs.writeFileSync(path.join(repo, "other.js"), "x\n");
  git(repo, "add", "-A");
  git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "other");
  const diff = reviewDiff(repo, worktree);
  assert.match(diff, /-export const add = \(a, b\) => a - b;\n\+export const add = \(a, b\) => a \+ b;/);
  assert.match(diff, /\+\+\+ b\/test\/math\.test\.js\n\+assert\(add\(2, 3\) === 5\);/, "a new file, which git diff alone doesn't show");
  assert.doesNotMatch(diff, /docs\/agentic|other\.js/);
  assert.match(reviewDiff(repo, worktree, "HEAD", 40), /\[The diff is cut here: \d+ characters in all/);
});

test("review.md: each round with its verdict and who reviewed", () => {
  const { store, ticket, add } = fixture();
  assert.equal(renderReviews(ticket, store.listItems(ticket.id)), null, "no review yet: no file");
  const ran = { tier: "strong", effort: "high", model: "opus" };
  add("review", "Misses AC2.\n\n### Blocking\n\n- **No negatives**", { round: 1, blocking: 1, ...ran });
  add("review", "Does what the spec says.\n\nNo findings.", { round: 2, blocking: 0, ...ran });
  const md = renderReviews(ticket, store.listItems(ticket.id))!;
  assert.match(md, /## Round 1: 1 blocking, sent back to the build\n\n.* · strong \(high\), opus\n\nMisses AC2\./);
  assert.match(md, /## Round 2: passed/);
});
