import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRunner, type QueryFn, type RunnerDeps } from "../src/agent.ts";
import type { CheckResult, RunCheck } from "../src/checks.ts";
import { PLAN_TOOLS, REVIEW_TOOLS, TEST_PATTERNS } from "../src/permissions.ts";
import { openStore, type Item, type Phase, type Status, type Ticket } from "../src/store.ts";
import { modelSettings, ticketModels } from "../src/models.ts";

const MODELS = ticketModels(undefined, modelSettings({})); // spec and plan strong (opus), build balanced (sonnet)

const PASS: CheckResult = { exitCode: 0, output: "all green", timedOut: false, durationMs: 5 };
const FAIL: CheckResult = { exitCode: 1, output: "1 test failed: add(2, 3) expected 5, got -1", timedOut: false, durationMs: 5 };

function setup(
  script: (options: Options) => AsyncGenerator<SDKMessage>,
  phase: Phase = "build",
  {
    checkCommand = null as string | null, checks = [] as CheckResult[], runCheck = undefined as RunCheck | undefined, maxFixRounds = 3,
    review = undefined as RunnerDeps["review"], worktree = "/tmp/wt-t-1",
  } = {},
) {
  const store = openStore(":memory:");
  const events = new EventEmitter();
  const calls: Options[] = [];
  const prompts: string[] = [];
  const query: QueryFn = ({ prompt, options }) => {
    calls.push(options);
    prompts.push(prompt);
    return script(options);
  };
  // Fake checks: answers from `checks` in order, the last one repeating.
  const checkCalls: { command: string; worktree: string }[] = [];
  const fakeCheck: RunCheck = async (command, worktree) => {
    checkCalls.push({ command, worktree });
    return checks[Math.min(checkCalls.length, checks.length) - 1] ?? PASS;
  };
  const recorded: string[] = [];
  const recordArtifacts = (_id: string, milestone: string) => void recorded.push(milestone);
  const runner = createRunner({ store, events, query, maxTurns: 5, maxBudgetUsd: 0.1, runCheck: runCheck ?? fakeCheck, maxFixRounds, recordArtifacts, review, testPatterns: TEST_PATTERNS });
  const ticket: Ticket = {
    id: "t-1", repo: "/tmp/repo", baseBranch: "main", prUrl: null, title: "t", prompt: "p", models: MODELS, status: "queued", phase, branch: "agent/t-1",
    worktree, sessionId: null, checkCommand, costUsd: 0, priorCostUsd: 0, createdAt: 0,
  };
  store.createTicket(ticket);
  const deltas: unknown[] = [];
  events.on("delta", (d) => deltas.push(d));
  const statusIs = (s: Status) =>
    new Promise<void>((resolve) => events.on("ticket", (t: Ticket) => t.status === s && resolve()));
  const nextRequest = () => new Promise<Item>((resolve) => events.on("item", (i: Item) => i.kind === "request" && i.meta.state === "pending" && resolve(i)));
  return { store, events, runner, calls, prompts, checkCalls, recorded, deltas, statusIs, nextRequest };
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
  assert.deepEqual(kinds, ["run", "assistant", "tool", "request", "result"]);
  assert.equal(store.listItems("t-1")[3].meta.state, "approved");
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
  const base = { repo: "/tmp/repo", baseBranch: "main", prUrl: null, title: "t", prompt: "p", models: MODELS, phase: "build" as const, branch: "b", worktree: "w", sessionId: null, checkCommand: null, costUsd: 0, priorCostUsd: 0, createdAt: 0 };
  store.createTicket({ ...base, id: "a", status: "needs_input" });
  store.createTicket({ ...base, id: "b", status: "done" });
  store.createTicket({ ...base, id: "c", status: "plan_review", phase: "plan" });
  store.createTicket({ ...base, id: "d", status: "checking" });
  store.createTicket({ ...base, id: "e", status: "checks_failed" });
  store.saveItem({ id: "r", ticketId: "a", kind: "request", text: "Bash: ls", meta: { state: "pending" }, ts: 0 });
  assert.equal(store.markInterrupted(), 2);
  assert.equal(store.getTicket("a")!.status, "interrupted");
  assert.equal(store.getTicket("b")!.status, "done");
  assert.equal(store.getTicket("c")!.status, "plan_review", "a plan waiting for review survives a restart");
  assert.equal(store.getTicket("d")!.status, "interrupted", "a check that was running is gone");
  assert.equal(store.getTicket("e")!.status, "checks_failed", "failed checks waiting for you survive");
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

test("approving the plan starts the build in a new session, from the plan, on the build model", async () => {
  let runs = 0;
  const { store, runner, calls, prompts, statusIs } = setup(async function* () {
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
  assert.deepEqual([calls[0].model, calls[0].effort], ["opus", "high"], "the plan on the plan model");
  assert.equal(calls[1].resume, undefined, "the build doesn't see the planning conversation");
  assert.deepEqual([calls[1].model, calls[1].effort], ["sonnet", "medium"], "the build on the build model");
  assert.match(prompts[1], /<request>\np\n<\/request>/, "no spec: the request instead");
  assert.ok(prompts[1].includes(`<plan>\n${PLAN}\n</plan>`), "the approved plan");
  assert.match(prompts[1], /Keep it small\./);
  assert.ok((calls[1].tools as string[]).includes("Edit"));
  const t = store.getTicket("t-1")!;
  assert.equal(t.phase, "build");
  assert.equal(t.costUsd, 0.03, "each session's cost is added: 0.01 planning + 0.02 building");
  assert.equal(store.listItems("t-1").find((i) => i.kind === "result")!.meta.model, "sonnet", "the card says which model ran");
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
    store, events, maxTurns: 5, maxBudgetUsd: 0.1, runCheck: async () => PASS, maxFixRounds: 3, recordArtifacts: () => {},
    query: ({ prompt, options }) => {
      seen.push(prompt);
      calls.push(options);
      return (async function* () {
        yield msg({ type: "result", subtype: "success", result: PLAN, total_cost_usd: 0.01, num_turns: 1, session_id: "s-1" });
      })();
    },
  });
  store.createTicket({ id: "t-1", repo: "/tmp/repo", baseBranch: "main", prUrl: null, title: "t", prompt: "p", models: MODELS, status: "queued", phase: "plan", branch: "b", worktree: "/tmp/w", sessionId: null, checkCommand: null, costUsd: 0, priorCostUsd: 0, createdAt: 0 });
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

// ---- step 03: the plan agrees on a check command; checks run after the build; failures loop back ----

const planResult = (checkCommand: string) =>
  msg({ type: "result", subtype: "success", result: "{json}", structured_output: { plan: PLAN, checkCommand }, total_cost_usd: 0.01, num_turns: 2, session_id: "s-1" });

test("planning returns structured output: the plan and a proposed check command", async () => {
  const { store, runner, calls, statusIs } = setup(async function* () {
    yield msg({ type: "assistant", message: { content: [{ type: "tool_use", name: "StructuredOutput", input: {} }] }, session_id: "s-1" });
    yield planResult("  npm test  ");
  }, "plan");
  const review = statusIs("plan_review");
  runner.enqueue("t-1", "plan it", false);
  await review;

  assert.equal((calls[0].outputFormat as { type: string }).type, "json_schema");
  const items = store.listItems("t-1");
  const plan = items.find((i) => i.kind === "plan")!;
  assert.equal(plan.text, PLAN, "from structured_output, not the raw result string");
  assert.equal(plan.meta.checkCommand, "npm test");
  assert.ok(!items.some((i) => i.kind === "tool"), "the StructuredOutput call is the plan card, not a tool card");
});

test("approving saves the command as edited; the build is checked and passes", async () => {
  let runs = 0;
  const { store, runner, calls, prompts, checkCalls, statusIs } = setup(async function* () {
    runs++;
    yield runs === 1 ? planResult("npm test") : result(0.02);
  }, "plan", { checks: [PASS] });
  const review = statusIs("plan_review");
  runner.enqueue("t-1", "plan it", false);
  await review;

  const done = statusIs("done");
  assert.ok(runner.reviewPlan("t-1", true, "", "npm test -- --runInBand"));
  await done;

  assert.equal(calls[1].outputFormat, undefined, "only planning returns structured output");
  assert.match(prompts[1], /npm test -- --runInBand/, "the build run knows which checks will run");
  assert.deepEqual(checkCalls, [{ command: "npm test -- --runInBand", worktree: "/tmp/wt-t-1" }]);
  assert.equal(store.getTicket("t-1")!.checkCommand, "npm test -- --runInBand");
  const items = store.listItems("t-1");
  assert.equal(items.find((i) => i.kind === "plan")!.meta.checkCommand, "npm test -- --runInBand");
  const check = items.find((i) => i.kind === "check")!;
  assert.equal(check.meta.passed, true);
  assert.equal(check.text, "all green");
});

test("approving without a command field keeps the proposed one; an empty one turns checks off", async () => {
  for (const [edited, expected] of [[undefined, "npm test"], ["", ""]] as const) {
    let runs = 0;
    const { store, runner, checkCalls, statusIs } = setup(async function* () {
      runs++;
      yield runs === 1 ? planResult("npm test") : result(0.02);
    }, "plan");
    const review = statusIs("plan_review");
    runner.enqueue("t-1", "plan it", false);
    await review;
    const done = statusIs("done");
    runner.reviewPlan("t-1", true, "", edited);
    await done;
    assert.equal(store.getTicket("t-1")!.checkCommand, expected);
    assert.equal(checkCalls.length, expected ? 1 : 0);
  }
});

test("no agreed command: the build finishes without checks", async () => {
  const { runner, checkCalls, statusIs } = setup(async function* () {
    yield result(0.01);
  }, "build", { checkCommand: "" });
  const done = statusIs("done");
  runner.enqueue("t-1", "build", true);
  await done;
  assert.equal(checkCalls.length, 0);
});

test("failing checks go back to the agent, which fixes them in the same session", async () => {
  const { store, runner, calls, prompts, checkCalls, statusIs } = setup(async function* () {
    yield result(0.01);
  }, "build", { checkCommand: "npm test", checks: [FAIL, FAIL, PASS] });
  const done = statusIs("done");
  runner.enqueue("t-1", "build", true);
  await done;

  assert.equal(checkCalls.length, 3);
  assert.equal(calls.length, 3, "the build, then two fix runs");
  assert.equal(calls[1].resume, "s-1");
  assert.match(prompts[1], /exit code 1/);
  assert.match(prompts[1], /expected 5, got -1/, "the agent sees the failure output");
  const checks = store.listItems("t-1").filter((i) => i.kind === "check");
  assert.deepEqual(checks.map((c) => [c.meta.passed, c.meta.fixRound]), [[false, 0], [false, 1], [true, 2]]);
});

test("only the last fix round escalates to the plan model", async () => {
  const { calls, runner, statusIs } = setup(async function* () {
    yield result(0.01);
  }, "build", { checkCommand: "npm test", checks: [FAIL], maxFixRounds: 2 });
  const waiting = statusIs("checks_failed");
  runner.enqueue("t-1", "build", false);
  await waiting;
  assert.deepEqual(calls.map((c) => c.model), ["sonnet", "sonnet", "opus"], "build, fix 1, fix 2 (the last)");
  assert.deepEqual(calls.map((c) => c.resume), [undefined, "s-1", "s-1"], "fixes stay in the build's session");
});

test("after maxFixRounds failed fixes the ticket waits for you; a message starts a fresh round", async () => {
  const { runner, calls, checkCalls, statusIs, store } = setup(async function* () {
    yield result(0.01);
  }, "build", { checkCommand: "npm test", checks: [FAIL], maxFixRounds: 2 });
  let waiting = statusIs("checks_failed");
  runner.enqueue("t-1", "build", true);
  await waiting;
  assert.equal(checkCalls.length, 3, "the first check, then one after each of 2 fixes");
  assert.equal(calls.length, 3);

  waiting = statusIs("checks_failed");
  runner.enqueue("t-1", "The fixture path is wrong, look at test/setup.ts", true); // what a follow-up message does
  await waiting;
  assert.equal(checkCalls.length, 6, "your message gets its own maxFixRounds");

  assert.ok(runner.cancel("t-1"), "cancel from checks_failed");
  assert.equal(store.getTicket("t-1")!.status, "cancelled");
});

test("a timed-out check counts as failed", async () => {
  const { runner, prompts, statusIs } = setup(async function* () {
    yield result(0.01);
  }, "build", { checkCommand: "npm test", checks: [{ ...FAIL, exitCode: null, timedOut: true }], maxFixRounds: 1 });
  const waiting = statusIs("checks_failed");
  runner.enqueue("t-1", "build", true);
  await waiting;
  assert.match(prompts[1], /timed out/);
});

test("cancelling while checks run stops them and cancels the ticket", async () => {
  let started!: () => void;
  const running = new Promise<void>((r) => (started = r));
  const slowCheck: RunCheck = (_c, _w, _r, signal) =>
    new Promise((resolve) => {
      started();
      signal.addEventListener("abort", () => resolve({ ...FAIL, exitCode: null }));
    });
  const { store, runner, statusIs } = setup(async function* () {
    yield result(0.01);
  }, "build", { checkCommand: "npm test", runCheck: slowCheck });
  const cancelled = statusIs("cancelled");
  runner.enqueue("t-1", "build", true);
  await running;
  assert.equal(store.getTicket("t-1")!.status, "checking");
  assert.ok(runner.cancel("t-1"));
  await cancelled;
  assert.ok(!store.listItems("t-1").some((i) => i.kind === "check"), "a killed check is not a result");
});

test("artifacts are recorded when the plan is approved and when the ticket stops, not on every run", async () => {
  let runs = 0;
  const { runner, recorded, statusIs } = setup(async function* () {
    runs++;
    yield runs === 1 ? planResult("npm test") : result(0.01);
  }, "plan", { checks: [FAIL, PASS] });
  const review = statusIs("plan_review");
  runner.enqueue("t-1", "plan it", false);
  await review;
  assert.deepEqual(recorded, [], "a plan waiting for review is not recorded yet");
  const done = statusIs("done");
  runner.reviewPlan("t-1", true, "");
  await done;
  await new Promise((r) => setImmediate(r)); // recorded right after the status changes
  assert.deepEqual(recorded, ["plan approved", "done"], "the fix round in between ends queued, not recorded");
});

test("a failure to record shows as an error card and doesn't stop the ticket", async () => {
  const store = openStore(":memory:");
  const events = new EventEmitter();
  const runner = createRunner({
    store, events, maxTurns: 5, maxBudgetUsd: 0.1, runCheck: async () => PASS, maxFixRounds: 3,
    recordArtifacts: () => { throw new Error("disk full"); },
    query: () => (async function* () { yield result(0.01); })(),
  });
  store.createTicket({ id: "t-1", repo: "/tmp/repo", baseBranch: "main", prUrl: null, title: "t", prompt: "p", models: MODELS, status: "queued", phase: "build", branch: "b", worktree: "/tmp/w", sessionId: null, checkCommand: "", costUsd: 0, priorCostUsd: 0, createdAt: 0 });
  const done = new Promise<void>((r) => events.on("ticket", (t: Ticket) => t.status === "done" && r()));
  runner.enqueue("t-1", "go", true);
  await done;
  await new Promise((r) => setImmediate(r));
  assert.equal(store.getTicket("t-1")!.status, "done");
  assert.match(store.listItems("t-1").find((i) => i.kind === "error")!.text, /audit artifacts: disk full/);
});

const SPEC = "## Problem\nadd() is wrong.\n\n## Acceptance criteria\nAC1: add(2, 3) is 5.";
const specResult = (spec: string) =>
  msg({ type: "result", subtype: "success", result: "{json}", structured_output: { spec }, total_cost_usd: 0.01, num_turns: 2, session_id: "s-1" });

test("spec first: spec → changes → approved spec → plan (same session) → approved plan → build (new session)", async () => {
  let runs = 0;
  const { store, runner, calls, prompts, recorded, statusIs } = setup(async function* () {
    runs++;
    if (runs <= 2) yield specResult(runs === 1 ? SPEC : `${SPEC}\nAC2: add(-1, 1) is 0.`);
    else if (runs === 3) yield planResult("node --test");
    else yield result(0.02);
  }, "spec");

  let review = statusIs("spec_review");
  runner.enqueue("t-1", "spec it", false);
  await review;
  assert.deepEqual(calls[0].tools, PLAN_TOOLS, "the spec run is read-only");
  assert.deepEqual(Object.keys((calls[0].outputFormat as any).schema.properties), ["spec"]);
  assert.equal(runner.reviewPlan("t-1", true, ""), false, "no plan to approve yet");

  review = statusIs("spec_review");
  assert.equal(runner.reviewSpec("t-1", false, "Cover negatives too."), true);
  await review;
  assert.match(prompts[1], /changes to the spec:\n\nCover negatives too\.[\s\S]*revised spec,/);
  assert.equal(calls[1].resume, "s-1");

  const planReview = statusIs("plan_review");
  runner.reviewSpec("t-1", true, "Keep it small.");
  await planReview;
  assert.match(prompts[2], /PLANNING phase[\s\S]*approved spec[\s\S]*Keep it small\./);
  assert.deepEqual(Object.keys((calls[2].outputFormat as any).schema.properties), ["plan", "checkCommand"]);
  assert.equal(calls[2].resume, "s-1", "the planner sees the spec conversation");

  const done = statusIs("done");
  runner.reviewPlan("t-1", true, "");
  await done;
  await new Promise((r) => setImmediate(r));
  const specs = store.listItems("t-1").filter((i) => i.kind === "spec");
  assert.deepEqual(specs.map((s) => s.meta.state), ["changes_requested", "approved"]);
  assert.equal(specs[0].meta.feedback, "Cover negatives too.");
  assert.equal(store.getTicket("t-1")!.phase, "build");
  assert.deepEqual(recorded, ["spec approved", "plan approved", "done"]);
  assert.equal(calls[3].resume, undefined);
  assert.match(prompts[3], /<spec>\n[\s\S]*AC2: add\(-1, 1\) is 0\.\n<\/spec>/, "the build gets the approved (revised) spec");
  assert.doesNotMatch(prompts[3], /<request>/);
});

test("cancelling a spec waiting for review", async () => {
  const { store, runner, statusIs } = setup(async function* () {
    yield specResult(SPEC);
  }, "spec");
  const review = statusIs("spec_review");
  runner.enqueue("t-1", "spec it", false);
  await review;
  assert.equal(runner.cancel("t-1"), true);
  assert.equal(store.getTicket("t-1")!.status, "cancelled");
  assert.equal(store.listItems("t-1").find((i) => i.kind === "spec")!.meta.state, "cancelled");
});

// ---- review (step 04) ----

const isReview = (o: Options) => Boolean((o.outputFormat as any)?.schema?.properties?.findings);
const verdict = (findings: unknown[], cost = 0.03) =>
  msg({ type: "result", subtype: "success", result: "", structured_output: { summary: "Checked against the plan.", findings }, total_cost_usd: cost, num_turns: 3, session_id: "s-review" });
const BLOCKING = { severity: "blocking", file: "math.js", title: "Negatives not handled", detail: "AC2 says add(-1, 1) is 0." };
const SUGGESTION = { severity: "suggestion", file: "math.js", title: "Name the constant", detail: "Optional." };

test("a passing build is reviewed in a new session, read-only, on the review tier; no blocking findings: done", async () => {
  const { store, runner, calls, prompts, statusIs } = setup(async function* (o) {
    yield isReview(o) ? verdict([SUGGESTION]) : result(0.01);
  }, "build", { checkCommand: "npm test", checks: [PASS], review: { maxRounds: 2, diff: () => "diff --git a/math.js b/math.js\n+fixed" } });
  const reviewing = statusIs("reviewing");
  const done = statusIs("done");
  runner.enqueue("t-1", "build", false);
  await reviewing;
  await done;

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].tools, REVIEW_TOOLS, "it reads; it can't edit, run commands or ask");
  assert.equal(calls[1].resume, undefined, "it never saw the build's conversation");
  assert.deepEqual([calls[1].model, calls[1].effort], ["opus", "high"]);
  assert.match(prompts[1], /<diff>\ndiff --git a\/math\.js b\/math\.js\n\+fixed\n<\/diff>/);
  assert.match(prompts[1], /<request>\np\n<\/request>/);
  assert.match(prompts[1], /The agreed checks \(`npm test`\) pass\./);
  const t = store.getTicket("t-1")!;
  assert.equal(t.sessionId, "s-1", "the build's session stays the ticket's: fix runs resume it");
  assert.equal(t.costUsd, 0.04);
  const review = store.listItems("t-1").find((i) => i.kind === "review")!;
  assert.deepEqual([review.meta.round, review.meta.blocking, review.meta.model], [1, 0, "opus"]);
  assert.match(review.text, /### Suggestions\n\n- \*\*Name the constant\*\*/);
});

test("blocking findings go back to the build's session; a fix may change a test only with your approval; then it waits", async () => {
  const worktree = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lab-rev-")));
  let builds = 0;
  let testEdit: unknown;
  let codeEdit: unknown;
  const { store, runner, calls, prompts, recorded, statusIs, nextRequest } = setup(async function* (o) {
    if (isReview(o)) return yield verdict([BLOCKING, SUGGESTION]);
    if (++builds === 2) {
      const ctx = { signal: o.abortController!.signal } as any;
      codeEdit = await o.canUseTool!("Edit", { file_path: path.join(worktree, "math.js") }, ctx);
      testEdit = await o.canUseTool!("Edit", { file_path: path.join(worktree, "test", "math.test.js") }, ctx);
    }
    yield result(0.01);
  }, "build", { checkCommand: "npm test", checks: [PASS], worktree, review: { maxRounds: 1, diff: () => "+change" } });
  const request = nextRequest();
  const waiting = statusIs("review_failed");
  runner.enqueue("t-1", "build", false);

  const req = await request;
  assert.match(req.text, /^A fix run wants to change a test\. Edit: .*math\.test\.js$/);
  runner.answer(req.id, { allow: true });
  await waiting;

  assert.deepEqual((codeEdit as any).behavior, "allow", "fixing the code itself doesn't ask");
  assert.deepEqual((testEdit as any).behavior, "allow", "you approved it");
  assert.equal(calls.length, 4, "build, review, fix, review again: then maxRounds is used up");
  assert.equal(calls[2].resume, "s-1", "the fix continues the build's session");
  assert.match(prompts[2], /found blocking problems:\n\n1\. Negatives not handled \(math\.js\)\n   AC2 says add\(-1, 1\) is 0\./);
  assert.doesNotMatch(prompts[2], /Name the constant/, "suggestions don't go back");
  const reviews = store.listItems("t-1").filter((i) => i.kind === "review");
  assert.deepEqual(reviews.map((r) => r.meta.round), [1, 2]);
  assert.equal(store.getTicket("t-1")!.costUsd.toFixed(6), "0.070000", "the build's session, 0.01 in all (a resumed session's total covers both runs), and two reviews at 0.03: the reviews don't double-count the build");
  await new Promise((r) => setImmediate(r)); // the run records its trail as it ends, just after the status
  assert.deepEqual(recorded, ["review failed"]);
});

test("a build that changed nothing isn't reviewed; a reviewer without a findings list stops the ticket for you", async () => {
  const empty = setup(async function* () {
    yield result(0.01);
  }, "build", { review: { maxRounds: 2, diff: () => "" } });
  const done = empty.statusIs("done");
  empty.runner.enqueue("t-1", "build", false);
  await done;
  assert.equal(empty.calls.length, 1);

  const broken = setup(async function* (o) {
    yield isReview(o) ? msg({ type: "result", subtype: "success", result: "LGTM", total_cost_usd: 0.01, num_turns: 1, session_id: "s-r" }) : result(0.01);
  }, "build", { review: { maxRounds: 2, diff: () => "+x" } });
  const failed = broken.statusIs("review_failed");
  broken.runner.enqueue("t-1", "build", false);
  await failed;
  assert.match(broken.store.listItems("t-1").at(-1)!.text, /no findings list/);
  assert.ok(broken.runner.cancel("t-1"), "review_failed rests: it can be cancelled");
});

test("the Debug tab's record: one run item (setup, then stats), tool results with how each call was allowed", async () => {
  const { store, runner, statusIs, nextRequest } = setup(async function* (options) {
    const ctx = (toolUseID: string) => ({ signal: options.abortController!.signal, toolUseID }) as any;
    yield msg({ type: "system", subtype: "init", session_id: "s-1", tools: ["Read", "Bash"], skills: ["pdf"], slash_commands: ["/review"], mcp_servers: [], model: "claude-x" });
    yield msg({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu-1", name: "Read", input: { file_path: "/tmp/wt-t-1/a.js" } }, { type: "tool_use", id: "tu-2", name: "Bash", input: { command: "npm test" } }] }, session_id: "s-1" });
    await options.canUseTool!("Bash", { command: "npm test" }, ctx("tu-2")); // asks you: denied below
    yield msg({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu-1", content: "x".repeat(9000) }, { type: "tool_result", tool_use_id: "tu-2", content: [{ type: "text", text: "denied" }], is_error: true }] }, session_id: "s-1" });
    yield msg({ type: "result", subtype: "success", result: "ok", total_cost_usd: 0.03, num_turns: 3, duration_ms: 1500, duration_api_ms: 1200, usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 300, cache_creation_input_tokens: 40 }, session_id: "s-1" });
  });
  const done = statusIs("done");
  const request = nextRequest();
  runner.enqueue("t-1", "p", false);
  runner.answer((await request).id, { allow: false });
  await done;

  const items = store.listItems("t-1");
  const runs = items.filter((i) => i.kind === "run");
  assert.equal(runs.length, 1, "written at the start and updated at the end: one item");
  assert.deepEqual(
    { run: runs[0].meta.run, tools: runs[0].meta.tools, skills: runs[0].meta.skills, slash: runs[0].meta.slashCommands, turns: runs[0].meta.turns, ms: runs[0].meta.durationMs, cost: runs[0].meta.costUsd, tokens: runs[0].meta.tokens },
    { run: "build", tools: ["Read", "Bash"], skills: ["pdf"], slash: ["/review"], turns: 3, ms: 1500, cost: 0.03, tokens: { input: 10, output: 20, cacheRead: 300, cacheWrite: 40 } },
  );
  const results = items.filter((i) => i.kind === "tool_result");
  assert.deepEqual(results.map((r) => [r.meta.toolUseId, r.meta.decision, r.meta.isError]), [
    ["tu-1", "not asked (the SDK allows it)", false],
    ["tu-2", "asked you: denied", true],
  ]);
  assert.match(results[0].text, /^x{8000}\n\[cut: 9000 characters in all\]$/);
  assert.equal(items.find((i) => i.kind === "tool" && i.meta.tool === "Bash")!.meta.toolUseId, "tu-2");
  assert.deepEqual(store.listStatusLog("t-1").map((s) => s.status), ["queued", "running", "needs_input", "running", "done"]);
});

test("a resumed session's run cost is its own, not the session's running total", async () => {
  let n = 0;
  const { store, runner, statusIs } = setup(async function* () {
    n++;
    yield msg({ type: "system", subtype: "init", session_id: "s-1" });
    yield msg({ type: "result", subtype: "success", result: "ok", total_cost_usd: n === 1 ? 0.05 : 0.08, num_turns: 1, session_id: "s-1" });
  });
  let done = statusIs("done");
  runner.enqueue("t-1", "p", false);
  await done;
  done = statusIs("done");
  runner.enqueue("t-1", "more", true);
  await done;
  const costs = store.listItems("t-1").filter((i) => i.kind === "run").map((r) => Number((r.meta.costUsd as number).toFixed(6)));
  assert.deepEqual(costs, [0.05, 0.03]);
});
