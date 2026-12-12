import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore, type Item } from "../../../src/core/store.ts";
import { ARTIFACTS_ROOT } from "../../../src/features/artifacts/artifacts.ts";
import { issues } from "../../../src/features/issues/index.ts";
import { shipping } from "../../../src/features/ship/index.ts";
import { type Gh, githubOrigin } from "../../../src/core/git.ts";
import { branchOf } from "../../../src/features/tickets/repos.ts";
import { createTicket, makeLab, MODELS, type TestTicket } from "../../lab.ts";
import { createWorktree, reviewDiff } from "../../../src/core/worktree.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const tmp = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lab-ship-")));
const write = (dir: string, file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};

/**
 * A repo whose origin reads as GitHub, while pushes land in a local bare repo (insteadOf rewrites the URL). A
 * hooks folder that the repo tracks, like .githooks: once the agent edits it, its files would be the hooks.
 */
function setup(opts: { github?: boolean; issue?: number } = {}) {
  const root = tmp();
  const bare = path.join(root, "github.git");
  git(root, "init", "-q", "--bare", "-b", "main", bare);
  const repo = path.join(root, "repo");
  fs.mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  write(repo, "math.js", "export const add = (a, b) => a - b;\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "init");
  if (opts.github !== false) {
    git(repo, "remote", "add", "origin", "https://github.com/octo/repo.git");
    git(repo, "config", `url.${bare}.insteadOf`, "https://github.com/octo/repo.git");
    git(repo, "push", "-q", "origin", "main");
  }
  git(repo, "config", "core.hooksPath", ".githooks");
  const marker = path.join(root, "hook-ran");
  const { branch, worktree } = createWorktree(repo, path.join(root, "wts"), "t-1", "Fix add");
  for (const hook of ["pre-commit", "post-commit", "pre-push", "post-merge"]) {
    write(worktree, `.githooks/${hook}`, `#!/bin/sh\necho ${hook} >> "${marker}"\n`);
    fs.chmodSync(path.join(worktree, ".githooks", hook), 0o755);
  }
  const store = openStore(":memory:");
  const ticket: TestTicket = {
    id: "t-1", repo, baseBranch: branchOf(repo, "HEAD"), prUrl: null, title: "Fix add", prompt: "add() subtracts.", models: MODELS,
    status: "done", phase: "build", branch, worktree, sessionId: "s", checkCommand: "", costUsd: 0, priorCostUsd: 0, createdAt: 0,
  };
  createTicket(store, ticket);
  const items: Pick<Item, "kind" | "text" | "meta">[] = [];
  const calls: string[][] = [];
  let prState = "OPEN";
  const gh: Gh = async (args) => {
    calls.push(args);
    if (args[1] === "create") return "Creating pull request…\nhttps://github.com/octo/repo/pull/7\n";
    if (args[1] === "view") return `${prState}\n`;
    if (args[0] === "issue" || args[0] === "label") return "";
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  const events = new EventEmitter();
  events.on("item", (it: Item) => items.push(it));
  const lab = makeLab({ store, events, more: [
    shipping({ gh, diff: (t) => reviewDiff(t.repo, t.worktree, "HEAD", undefined, [ARTIFACTS_ROOT]), pollMin: 0 }),
    ...(opts.issue ? [issues({ gh, allowed: () => true })] : []),
  ] });
  if (opts.issue) lab.created(store.getTicket("t-1")!, { baseBranch: ticket.baseBranch!, body: { issue: opts.issue } });
  type Shipper = { afterDone: (id: string) => void; ship: (id: string) => Promise<void>; poll: () => Promise<void> };
  const shipper = lab.feature<Shipper>("ship")!;
  const settled = async () => {
    for (let i = 0; i < 100 && store.getTicket("t-1")!.status === "shipping"; i++) await new Promise((r) => setTimeout(r, 20));
  };
  return { root, bare, repo, worktree, branch, marker, store, lab, items, calls, shipper, settled, setPrState: (s: string) => (prState = s) };
}

test("a done GitHub ticket ships on its own: commit, push (hooks off), PR against the branch it started from", async () => {
  const s = setup();
  assert.deepEqual(githubOrigin(s.repo), { owner: "octo", name: "repo" }, "the configured URL, not the rewritten one");
  write(s.worktree, "math.js", "export const add = (a, b) => a + b;\n");
  s.shipper.afterDone("t-1");
  assert.equal(s.store.getTicket("t-1")!.status, "shipping", "set before afterDone returns: nothing else starts in between");
  await s.settled();
  const t = s.lab.view(s.store.getTicket("t-1")!);
  assert.equal(t.status, "pr_open", JSON.stringify(s.items));
  assert.equal(t.prUrl, "https://github.com/octo/repo/pull/7");
  assert.match(git(s.bare, "show", `${s.branch}:math.js`), /a \+ b/, "the work reached 'GitHub'");
  const create = s.calls.find((c) => c[1] === "create")!;
  assert.deepEqual(create.slice(0, 6), ["pr", "create", "--head", s.branch, "--base", "main"]);
  assert.equal(create[create.indexOf("--title") + 1], "Fix add");
  assert.ok(!fs.existsSync(s.marker), `no hook ran: ${fs.existsSync(s.marker) && fs.readFileSync(s.marker, "utf8")}`);

  // A follow-up's change goes to the same PR: pushed, no second PR.
  write(s.worktree, "math.test.js", "// test\n");
  s.store.updateTicket("t-1", { status: "done" });
  s.shipper.afterDone("t-1");
  await s.settled();
  assert.equal(s.store.getTicket("t-1")!.status, "pr_open");
  assert.equal(s.calls.filter((c) => c[1] === "create").length, 1);
  assert.match(git(s.bare, "ls-tree", "--name-only", s.branch), /math\.test\.js/);
  assert.equal(s.items.at(-1)!.text, "Pushed the new commits to the pull request.");
});

test("never a forced push: if the PR branch moved on GitHub, the ticket waits in ship_failed with git's reason", async () => {
  const s = setup();
  write(s.worktree, "math.js", "export const add = (a, b) => a + b;\n");
  s.shipper.afterDone("t-1");
  await s.settled();
  // Someone commits on the PR branch on GitHub.
  const other = path.join(s.root, "other");
  git(s.root, "clone", "-q", "-b", s.branch, s.bare, other);
  write(other, "theirs.md", "theirs\n");
  git(other, "add", "-A");
  git(other, "commit", "-qm", "theirs");
  git(other, "push", "-q");
  write(s.worktree, "mine.md", "mine\n");
  s.store.updateTicket("t-1", { status: "done" });
  s.shipper.afterDone("t-1");
  await s.settled();
  assert.equal(s.store.getTicket("t-1")!.status, "ship_failed");
  assert.match(s.items.at(-1)!.text, /Could not ship: .*(rejected|fetch first|non-fast-forward)/s);
  assert.match(git(s.bare, "ls-tree", "--name-only", s.branch), /theirs\.md/, "their commit is still there");
});

test("nothing ships on its own without a change, without GitHub, or once the ticket moved on", () => {
  const s = setup(); // the hooks folder the setup wrote is a change too: remove it
  fs.rmSync(path.join(s.worktree, ".githooks"), { recursive: true });
  write(s.worktree, "docs/agentic/x/intent.md", "audit only\n");
  s.shipper.afterDone("t-1");
  assert.equal(s.store.getTicket("t-1")!.status, "done", "the audit trail alone isn't a change");
  write(s.worktree, "math.js", "changed\n");
  s.store.updateTicket("t-1", { status: "queued" }); // a follow-up got in first
  s.shipper.afterDone("t-1");
  assert.equal(s.store.getTicket("t-1")!.status, "queued");
  const local = setup({ github: false });
  local.shipper.afterDone("t-1");
  assert.equal(local.store.getTicket("t-1")!.status, "done", "a local repo merges only on your button");
  assert.equal(local.calls.length + s.calls.length, 0);
});

test("a merged or closed PR removes the worktree, unless a follow-up started meanwhile", async () => {
  const s = setup();
  write(s.worktree, "math.js", "fixed\n");
  s.shipper.afterDone("t-1");
  await s.settled();
  await s.shipper.poll();
  assert.ok(fs.existsSync(s.worktree), "still open: kept");

  s.setPrState("MERGED");
  const gh = s.calls.length;
  const poll = s.shipper.poll();
  s.store.updateTicket("t-1", { status: "running" }); // while gh answers
  await poll;
  assert.equal(s.calls.length, gh + 1);
  assert.ok(fs.existsSync(s.worktree), "a run is using it");

  s.store.updateTicket("t-1", { status: "pr_open" });
  await s.shipper.poll();
  assert.equal(s.store.getTicket("t-1")!.status, "merged");
  assert.ok(!fs.existsSync(s.worktree));
  assert.ok(git(s.repo, "branch", "--list", s.branch), "the branch stays");
});

test("Ship on a local repo merges into the branch it started from, only into a clean checkout on that branch", async () => {
  const s = setup({ github: false });
  write(s.worktree, "math.js", "export const add = (a, b) => a + b;\n");
  write(s.repo, "math.js", "dirty\n");
  await assert.rejects(s.shipper.ship("t-1"), /uncommitted changes/);
  git(s.repo, "checkout", "-q", "--", "math.js");
  git(s.repo, "checkout", "-q", "-b", "other");
  await assert.rejects(s.shipper.ship("t-1"), /is on other: check out main/);
  git(s.repo, "checkout", "-q", "main");

  await s.shipper.ship("t-1");
  assert.equal(s.store.getTicket("t-1")!.status, "merged");
  assert.match(fs.readFileSync(path.join(s.repo, "math.js"), "utf8"), /a \+ b/);
  assert.match(git(s.repo, "log", "-1", "--format=%s"), /^Merge agent\/.*: Fix add$/);
  assert.match(git(s.repo, "log", "-5", "--format=%B"), /Written by agents in SDLCopilot \(ticket /);
  assert.ok(!fs.existsSync(s.worktree));
  assert.ok(!fs.existsSync(s.marker), "post-merge didn't run, though the merge brought .githooks into your checkout");
  await assert.rejects(s.shipper.ship("t-1"), /A merged ticket can't ship/);
});

test("a merge conflict leaves your checkout as it was", async () => {
  const s = setup({ github: false });
  write(s.worktree, "math.js", "theirs\n");
  write(s.repo, "math.js", "mine\n");
  git(s.repo, "commit", "-qam", "mine");
  await assert.rejects(s.shipper.ship("t-1"), /The merge stopped.*as it was/s);
  assert.equal(git(s.repo, "status", "--porcelain"), "");
  // Line endings as git checks files out (core.autocrlf turns them into \r\n on Windows runners).
  assert.equal(fs.readFileSync(path.join(s.repo, "math.js"), "utf8").replace(/\r\n/g, "\n"), "mine\n");
  assert.equal(s.store.getTicket("t-1")!.status, "done");
  assert.ok(fs.existsSync(s.worktree));
});

test("a restart cuts a push off: the ticket can ship again without a new agent run", () => {
  const store = openStore(":memory:");
  const s = setup();
  store.createTicket({ ...s.store.getTicket("t-1")!, status: "shipping" });
  store.markInterrupted(s.lab.statuses);
  assert.equal(store.getTicket("t-1")!.status, "ship_failed");
});

test("a ticket from an issue: the PR closes it, and the issue hears when the ticket starts and when the PR opens", async () => {
  const s = setup({ issue: 12 });
  write(s.worktree, "math.js", "export const add = (a, b) => a + b;\n");
  s.shipper.afterDone("t-1");
  await s.settled();
  assert.equal(s.store.getTicket("t-1")!.status, "pr_open");
  const create = s.calls.find((c) => c[1] === "create")!;
  assert.match(create[create.indexOf("--body") + 1], /^Closes octo\/repo#12\n\n---\nOpened by SDLCopilot/, "the issue, not the request quoting it");
  await new Promise((r) => setImmediate(r));
  const comments = s.calls.filter((c) => c[0] === "issue" && c[1] === "comment");
  assert.deepEqual(comments.map((c) => c.slice(2, 5)), [["12", "-R", "octo/repo"], ["12", "-R", "octo/repo"]]);
  assert.match(comments[0][6], /An agent started on this issue in SDLCopilot \(ticket `t-1`/);
  assert.ok(s.calls.some((c) => c[0] === "label" && c[1] === "create" && c.includes("Set by SDLCopilot")), "labels are described as set by SDLCopilot");
  assert.equal(comments[1][6], "Pull request: https://github.com/octo/repo/pull/7");
  // The label followed the ticket: done (shipping), shipping, PR open; created once each, the old one removed.
  const edits = s.calls.filter((c) => c[1] === "edit").map((c) => c.slice(5).join(" "));
  assert.deepEqual(edits, ["--add-label agent: shipping", "--add-label agent: pr open --remove-label agent: shipping"]);
  s.setPrState("MERGED");
  await s.shipper.poll();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(s.calls.filter((c) => c[1] === "edit").at(-1)!.slice(5).join(" "), "--remove-label agent: pr open", "merged: no label (the issue closes)");
  assert.deepEqual(s.lab.view(s.store.getTicket("t-1")!).issue, { repo: "octo/repo", number: 12, url: "https://github.com/octo/repo/issues/12" });
});
