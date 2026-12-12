import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { QueryFn } from "../../src/core/runner.ts";
import { openStore, type Ticket } from "../../src/core/store.ts";
import { createTicket, makeLab, MODELS, msg, result } from "../lab.ts";

/** A lab whose runs each wait until the test lets them finish (or ask you something). */
function pool(maxParallel: number, n: number) {
  const store = openStore(":memory:");
  const events = new EventEmitter();
  const started: string[] = [];
  const finish = new Map<string, () => void>();
  const asks = new Map<string, () => void>();
  const query: QueryFn = ({ options }) => (async function* () {
    const id = options.cwd!.split("/").pop()!;
    started.push(id);
    yield msg({ type: "system", subtype: "init", session_id: id });
    // Parks on a question when the test asks for one, then waits to be let go.
    await new Promise<void>((go) => asks.set(id, go));
    if (id.endsWith("ask")) await options.canUseTool!("Bash", { command: "make" }, { signal: options.abortController!.signal } as never);
    await new Promise<void>((go) => finish.set(id, go));
    if (options.abortController!.signal.aborted) throw new Error("aborted");
    yield result(0);
  })();
  const lab = makeLab({ store, events, query, maxParallel });
  const ids = Array.from({ length: n }, (_, i) => `t-${i + 1}`);
  for (const id of ids) {
    createTicket(store, { id, repo: "/tmp/repo", baseBranch: "main", prUrl: null, title: id, prompt: "p", models: MODELS, status: "queued", phase: "build", branch: `agent/${id}`, worktree: `/tmp/wt/${id}`, sessionId: null, checkCommand: null, costUsd: 0, priorCostUsd: 0, createdAt: 0 });
  }
  const statusIs = (id: string, s: string) => new Promise<void>((resolve) => events.on("ticket", (t: Ticket) => t.id === id && t.status === s && resolve()));
  const tick = () => new Promise((r) => setTimeout(r, 10));
  return { store, lab, ids, started, finish, asks, statusIs, tick };
}

test("runs up to maxParallel tickets at once; finishing one starts the next", async () => {
  const { lab, ids, started, asks, finish, statusIs, tick, store } = pool(3, 4);
  for (const id of ids) lab.enqueue(id, "p");
  await tick();
  assert.deepEqual(started, ["t-1", "t-2", "t-3"]);
  assert.equal(store.getTicket("t-4")!.status, "queued");

  const done = statusIs("t-2", "done");
  asks.get("t-2")!();
  await tick();
  finish.get("t-2")!();
  await done;
  await tick();
  assert.deepEqual(started, ["t-1", "t-2", "t-3", "t-4"]);
});

test("a run waiting for your answer frees its slot", async () => {
  const { lab, started, asks, statusIs, tick, store } = pool(1, 0);
  for (const id of ["t-ask", "t-2"]) {
    createTicket(store, { id, repo: "/tmp/repo", baseBranch: "main", prUrl: null, title: id, prompt: "p", models: MODELS, status: "queued", phase: "build", branch: `agent/${id}`, worktree: `/tmp/wt/${id}`, sessionId: null, checkCommand: null, costUsd: 0, priorCostUsd: 0, createdAt: 0 });
    lab.enqueue(id, "p");
  }
  await tick();
  assert.deepEqual(started, ["t-ask"]);
  const needs = statusIs("t-ask", "needs_input");
  asks.get("t-ask")!();
  await needs;
  await tick();
  assert.deepEqual(started, ["t-ask", "t-2"]);
});

test("cancel stops only its own ticket", async () => {
  const { lab, ids, asks, finish, statusIs, tick, store } = pool(2, 2);
  for (const id of ids) lab.enqueue(id, "p");
  await tick();
  const cancelled = statusIs("t-1", "cancelled");
  assert.ok(lab.cancel("t-1"));
  asks.get("t-1")!();
  await tick();
  finish.get("t-1")!();
  await cancelled;
  assert.equal(store.getTicket("t-2")!.status, "running");
  const done = statusIs("t-2", "done");
  asks.get("t-2")!();
  await tick();
  finish.get("t-2")!();
  await done;
});

test("the agent's Bash: sandboxed in the build, test files read-only in a fix run, none in the plan", async () => {
  const { execFileSync } = await import("node:child_process");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const wt = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lab-sandbox-")));
  fs.mkdirSync(path.join(wt, "test"));
  fs.writeFileSync(path.join(wt, "math.js"), "");
  fs.writeFileSync(path.join(wt, "test", "math.test.js"), "");
  execFileSync("git", ["init", "-q"], { cwd: wt });
  execFileSync("git", ["add", "."], { cwd: wt });
  fs.writeFileSync(path.join(wt, "test", "new.test.js"), ""); // the build's new test, not committed yet

  const store = openStore(":memory:");
  const events = new EventEmitter();
  const calls: Options[] = [];
  const query: QueryFn = ({ options }) => (calls.push(options), (async function* () { yield result(0); })());
  const lab = makeLab({ store, events, query, agentSandbox: { allowedDomains: ["registry.npmjs.org"], env: { PATH: "" }, home: "/Users/me" } });
  createTicket(store, { id: "t-1", repo: wt, baseBranch: "main", prUrl: null, title: "t", prompt: "p", models: MODELS, status: "queued", phase: "build", branch: "agent/t-1", worktree: wt, sessionId: null, checkCommand: null, costUsd: 0, priorCostUsd: 0, createdAt: 0 });
  const settled = () => new Promise<void>((resolve) => events.on("ticket", (t: Ticket) => ["done", "failed", "plan_review"].includes(t.status) && resolve()));

  let s = settled();
  lab.enqueue("t-1", "p");
  await s;
  const build = calls[0].sandbox!;
  assert.equal(build.autoAllowBashIfSandboxed, true);
  assert.equal(build.allowUnsandboxedCommands, true, "a command that leaves the sandbox asks you");
  assert.deepEqual(build.network?.allowedDomains, ["registry.npmjs.org"]);
  assert.deepEqual(build.filesystem?.denyRead, ["/Users/me"]);
  assert.ok(build.filesystem?.allowRead?.includes(wt) && build.filesystem.allowRead.includes(path.join(wt, ".git")));
  assert.deepEqual(build.filesystem?.denyWrite, [path.join(wt, ".git")], "the worktree's .git file says where git runs: never writable");

  s = settled();
  lab.enqueue("t-1", "fix", { resume: true, fix: true });
  await s;
  assert.deepEqual(calls[1].sandbox!.filesystem?.denyWrite?.toSorted(), [".git", "test/math.test.js", "test/new.test.js"].map((f) => path.join(wt, f)));

  s = settled();
  lab.enqueue("t-1", "plan", { phase: "plan" });
  await s;
  assert.equal(calls[2].sandbox, undefined, "the plan has no Bash");
  fs.rmSync(wt, { recursive: true, force: true });
});
