import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore, type Item } from "../../../src/core/store.ts";
import { artifactDir, recordArtifacts } from "../../../src/features/artifacts/artifacts.ts";
import { renderReviews } from "../../../src/features/review/index.ts";
import { createWorktree } from "../../../src/core/worktree.ts";
import { createTicket, makeLab, MODELS, type TestTicket } from "../../lab.ts";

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
