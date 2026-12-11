import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore, type Item } from "../../src/core/store.ts";
import { ARTIFACTS_ROOT, artifactDir, recordArtifacts } from "../../src/features/artifacts/artifacts.ts";
import { createWorktree, reviewDiff, slugify, ticketName } from "../../src/core/worktree.ts";
import { createTicket, makeLab, MODELS, type TestTicket } from "../lab.ts";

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
  const diff = reviewDiff(repo, worktree, "HEAD", undefined, [ARTIFACTS_ROOT]);
  assert.match(diff, /-export const add = \(a, b\) => a - b;\n\+export const add = \(a, b\) => a \+ b;/);
  assert.match(diff, /\+\+\+ b\/test\/math\.test\.js\n\+assert\(add\(2, 3\) === 5\);/, "a new file, which git diff alone doesn't show");
  assert.doesNotMatch(diff, /docs\/agentic|other\.js/);
  assert.match(reviewDiff(repo, worktree, "HEAD", 40), /\[The diff is cut here: \d+ characters in all/);
});
