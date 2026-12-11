import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { createRunner, type QueryFn } from "../src/agent.ts";
import { openStore, type Item, type Phase, type Status, type Ticket } from "../src/store.ts";

function setup(script: (options: Options) => AsyncGenerator<SDKMessage>, phase: Phase = "build") {
  const store = openStore(":memory:");
  const events = new EventEmitter();
  const calls: Options[] = [];
  const query: QueryFn = ({ options }) => {
    calls.push(options);
    return script(options);
  };
  const runner = createRunner({ store, events, query, maxTurns: 5, maxBudgetUsd: 0.1 });
  const ticket: Ticket = {
    id: "t-1", title: "t", prompt: "p", model: "haiku", status: "queued", phase, branch: "agent/t-1",
    worktree: "/tmp/wt-t-1", sessionId: null, costUsd: 0, createdAt: 0,
  };
  store.createTicket(ticket);
  const deltas: unknown[] = [];
  events.on("delta", (d) => deltas.push(d));
  const statusIs = (s: Status) =>
    new Promise<void>((resolve) => events.on("ticket", (t: Ticket) => t.status === s && resolve()));
  const nextRequest = () => new Promise<Item>((resolve) => events.on("item", (i: Item) => i.kind === "request" && i.meta.state === "pending" && resolve(i)));
  return { store, events, runner, calls, deltas, statusIs, nextRequest };
}

const msg = (m: unknown) => m as SDKMessage;
const result = (cost: number) => msg({ type: "result", subtype: "success", result: "All done", total_cost_usd: cost, num_turns: 2, session_id: "s-1" });

test("Bash waits for approval, then the run completes and is stored", async () => {
  let bashDecision: unknown;
  const { store, runner, calls, deltas, statusIs, nextRequest } = setup(async function* (options) {
    yield msg({ type: "system", subtype: "init", session_id: "s-1" });
    yield msg({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } }, session_id: "s-1" });
    yield msg({ type: "assistant", message: { content: [{ type: "text", text: "Hello" }, { type: "tool_use", name: "Bash", input: { command: "ls" } }] }, session_id: "s-1" });
    bashDecision = await options.canUseTool!("Bash", { command: "ls" }, { signal: options.abortController!.signal } as any);
    yield result(0.02);
  });

  const done = statusIs("done");
  const needs = statusIs("needs_input");
  const request = nextRequest();
  runner.enqueue("t-1", "p", false);

  // Safety settings reach the SDK.
  assert.deepEqual(calls[0].settingSources, []);
  assert.equal(calls[0].permissionMode, "default");
  assert.ok(!calls[0].tools || (Array.isArray(calls[0].tools) && !calls[0].tools.includes("WebFetch")));
  assert.equal(calls[0].allowedTools, undefined, "nothing may skip canUseTool");
  assert.equal(calls[0].strictMcpConfig, true, "no MCP servers from the account or settings");
  assert.deepEqual(calls[0].mcpServers, {});

  const req = await request;
  await needs;
  assert.equal(req.text, "Bash: ls");
  assert.ok(runner.answer(req.id, { allow: true }));
  await done;

  assert.deepEqual(bashDecision, { behavior: "allow" });
  const t = store.getTicket("t-1")!;
  assert.equal(t.sessionId, "s-1");
  assert.equal(t.costUsd, 0.02);
  const kinds = store.listItems("t-1").map((i) => i.kind);
  assert.deepEqual(kinds, ["assistant", "tool", "request", "result"]);
  assert.equal(store.listItems("t-1")[2].meta.state, "approved");
  assert.equal(deltas.length, 1, "deltas are emitted but not stored");
});

test("AskUserQuestion answers are keyed by the question text", async () => {
  let decision: any;
  const input = { questions: [{ question: "Which DB?", header: "DB", options: [{ label: "SQLite" }, { label: "Postgres" }] }] };
  const { runner, statusIs, nextRequest } = setup(async function* (options) {
    decision = await options.canUseTool!("AskUserQuestion", input, { signal: options.abortController!.signal } as any);
    yield result(0.01);
  });
  const done = statusIs("done");
  const request = nextRequest();
  runner.enqueue("t-1", "p", false);
  runner.answer((await request).id, { allow: true, answers: { "Which DB?": "SQLite", "Injected?": "x" } });
  await done;
  assert.equal(decision.behavior, "allow");
  assert.deepEqual(decision.updatedInput.answers, { "Which DB?": "SQLite" });
});

test("cancel settles a pending request and marks the ticket cancelled", async () => {
  let decision: any;
  const { store, runner, statusIs, nextRequest } = setup(async function* (options) {
    decision = await options.canUseTool!("Bash", { command: "rm -rf /" }, { signal: options.abortController!.signal } as any);
    if (options.abortController!.signal.aborted) throw new Error("aborted");
    yield result(0);
  });
  const cancelled = statusIs("cancelled");
  const request = nextRequest();
  runner.enqueue("t-1", "p", false);
  await request;
  runner.cancel("t-1");
  await cancelled;
  assert.equal(decision.behavior, "deny");
  assert.equal(store.listItems("t-1")[0].meta.state, "expired");
});

test("a run that throws is marked failed with the error", async () => {
  const { store, runner, statusIs } = setup(async function* () {
    throw new Error("auth failed");
  });
  const failed = statusIs("failed");
  runner.enqueue("t-1", "p", false);
  await failed;
  assert.equal(store.listItems("t-1").at(-1)!.text, "auth failed");
});

test("an error result followed by the SDK's throw shows one error, not two", async () => {
  const { store, runner, events } = setup(async function* () {
    yield msg({ type: "result", subtype: "error_max_budget_usd", errors: ["Reached maximum budget"], total_cost_usd: 0.2, num_turns: 2, session_id: "s-1" });
    throw new Error("Claude Code returned an error result: Reached maximum budget");
  });
  const settled = new Promise<void>((r) => events.on("ticket", (t: Ticket) => t.status === "failed" && setImmediate(r)));
  runner.enqueue("t-1", "p", false);
  await settled;
  assert.equal(store.listItems("t-1").filter((i) => i.kind === "error").length, 1);
});

test("resume passes the stored session id", async () => {
  const { store, runner, calls, statusIs } = setup(async function* () {
    yield result(0.05);
  });
  store.updateTicket("t-1", { sessionId: "s-old" });
  const done = statusIs("done");
  runner.enqueue("t-1", "again", true);
  await done;
  assert.equal(calls[0].resume, "s-old");
});

test("restart marks unfinished tickets and open requests as interrupted", () => {
  const store = openStore(":memory:");
  const base = { title: "t", prompt: "p", model: "haiku", phase: "build" as const, branch: "b", worktree: "w", sessionId: null, costUsd: 0, createdAt: 0 };
  store.createTicket({ ...base, id: "a", status: "needs_input" });
  store.createTicket({ ...base, id: "b", status: "done" });
  store.createTicket({ ...base, id: "c", status: "plan_review", phase: "plan" });
  store.saveItem({ id: "r", ticketId: "a", kind: "request", text: "Bash: ls", meta: { state: "pending" }, ts: 0 });
  assert.equal(store.markInterrupted(), 1);
  assert.equal(store.getTicket("a")!.status, "interrupted");
  assert.equal(store.getTicket("b")!.status, "done");
  assert.equal(store.getTicket("c")!.status, "plan_review", "a plan waiting for review survives a restart");
  assert.equal(store.listItems("a")[0].meta.state, "expired");
});

const PLAN = "## Goal\nFix add.";

test("plan phase: read-only tools, and the final message becomes a plan waiting for review", async () => {
  const { store, runner, calls, statusIs } = setup(async function* () {
    yield msg({ type: "assistant", message: { content: [{ type: "text", text: PLAN }] }, session_id: "s-1" });
    yield msg({ type: "result", subtype: "success", result: PLAN, total_cost_usd: 0.01, num_turns: 3, session_id: "s-1" });
  }, "plan");
  const review = statusIs("plan_review");
  runner.enqueue("t-1", "plan it", false);
  await review;

  assert.deepEqual(calls[0].tools, ["Read", "Glob", "Grep", "AskUserQuestion"], "no Edit, Write or Bash while planning");
  const items = store.listItems("t-1");
  const plan = items.find((i) => i.kind === "plan")!;
  assert.equal(plan.text, PLAN);
  assert.equal(plan.meta.state, "pending");
  assert.ok(!items.some((i) => i.kind === "result"), "no 'Completed.' card: the plan is the outcome");
  assert.equal(store.getTicket("t-1")!.costUsd, 0.01);
});

test("approving the plan resumes the same session in the build phase with all tools", async () => {
  let runs = 0;
  const { store, runner, calls, statusIs } = setup(async function* () {
    runs++;
    yield msg({ type: "result", subtype: "success", result: runs === 1 ? PLAN : "Fixed.", total_cost_usd: 0.01 * runs, num_turns: 1, session_id: "s-1" });
  }, "plan");
  const review = statusIs("plan_review");
  runner.enqueue("t-1", "plan it", false);
  await review;

  const done = statusIs("done");
  assert.ok(runner.reviewPlan("t-1", true, "Keep it small."));
  await done;

  assert.equal(calls.length, 2);
  assert.equal(calls[1].resume, "s-1", "the build run continues the planning conversation");
  assert.ok((calls[1].tools as string[]).includes("Edit"));
  const t = store.getTicket("t-1")!;
  assert.equal(t.phase, "build");
  assert.equal(t.costUsd, 0.02);
  const plan = store.listItems("t-1").find((i) => i.kind === "plan")!;
  assert.equal(plan.meta.state, "approved");
  assert.equal(plan.meta.feedback, "Keep it small.");
  assert.equal(runner.reviewPlan("t-1", true, ""), false, "a plan can be reviewed only while it waits");
});

test("requesting changes re-runs planning with the feedback, still read-only", async () => {
  const seen: string[] = [];
  const store = openStore(":memory:");
  const events = new EventEmitter();
  const calls: Options[] = [];
  const runner = createRunner({
    store, events, maxTurns: 5, maxBudgetUsd: 0.1,
    query: ({ prompt, options }) => {
      seen.push(prompt);
      calls.push(options);
      return (async function* () {
        yield msg({ type: "result", subtype: "success", result: PLAN, total_cost_usd: 0.01, num_turns: 1, session_id: "s-1" });
      })();
    },
  });
  store.createTicket({ id: "t-1", title: "t", prompt: "p", model: "haiku", status: "queued", phase: "plan", branch: "b", worktree: "/tmp/w", sessionId: null, costUsd: 0, createdAt: 0 });
  const reviews = () => new Promise<void>((r) => events.once("ticket", function on(t: Ticket) { t.status === "plan_review" ? r() : events.once("ticket", on); }));
  let wait = reviews();
  runner.enqueue("t-1", "plan it", false);
  await wait;
  wait = reviews();
  assert.ok(runner.reviewPlan("t-1", false, "Also add a test."));
  await wait;

  assert.match(seen[1], /Also add a test\./);
  assert.deepEqual(calls[1].tools, ["Read", "Glob", "Grep", "AskUserQuestion"]);
  assert.equal(store.getTicket("t-1")!.phase, "plan");
  const plans = store.listItems("t-1").filter((i) => i.kind === "plan");
  assert.deepEqual(plans.map((p) => p.meta.state), ["changes_requested", "pending"], "the old plan keeps its verdict, the new one waits");
});

test("cancelling while a plan waits closes the plan", async () => {
  const { store, runner, statusIs } = setup(async function* () {
    yield msg({ type: "result", subtype: "success", result: PLAN, total_cost_usd: 0.01, num_turns: 1, session_id: "s-1" });
  }, "plan");
  const review = statusIs("plan_review");
  runner.enqueue("t-1", "plan it", false);
  await review;
  assert.ok(runner.cancel("t-1"));
  assert.equal(store.getTicket("t-1")!.status, "cancelled");
  assert.equal(store.listItems("t-1").find((i) => i.kind === "plan")!.meta.state, "cancelled");
});
