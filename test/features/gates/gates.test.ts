import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { PLAN_TOOLS } from "../../../src/features/gates/index.ts";
import { openStore, type Ticket } from "../../../src/core/store.ts";
import { createTicket, makeLab, MODELS, PASS, setup, msg, result, PLAN, planResult, SPEC, specResult, verdict } from "../../lab.ts";

test("plan phase: read-only tools, and the final message becomes a plan waiting for review", async () => {
  const { store, runner, calls, statusIs } = setup(async function* () {
    yield msg({ type: "assistant", message: { content: [{ type: "text", text: PLAN }] }, session_id: "s-1" });
    yield msg({ type: "result", subtype: "success", result: PLAN, total_cost_usd: 0.01, num_turns: 3, session_id: "s-1" });
  }, "plan");
  const review = statusIs("plan_review");
  runner.enqueue("t-1", "plan it");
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
  runner.enqueue("t-1", "plan it");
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
  const runner = makeLab({
    store, events, runCheck: async () => PASS,
    query: ({ prompt, options }) => {
      seen.push(prompt);
      calls.push(options);
      return (async function* () {
        yield msg({ type: "result", subtype: "success", result: PLAN, total_cost_usd: 0.01, num_turns: 1, session_id: "s-1" });
      })();
    },
  });
  createTicket(store, { id: "t-1", repo: "/tmp/repo", baseBranch: "main", prUrl: null, title: "t", prompt: "p", models: MODELS, status: "queued", phase: "plan", branch: "b", worktree: "/tmp/w", sessionId: null, checkCommand: null, costUsd: 0, priorCostUsd: 0, createdAt: 0 });
  const reviews = () => new Promise<void>((r) => events.once("ticket", function on(t: Ticket) { t.status === "plan_review" ? r() : events.once("ticket", on); }));
  let wait = reviews();
  runner.enqueue("t-1", "plan it");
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
  runner.enqueue("t-1", "plan it");
  await review;
  assert.ok(runner.cancel("t-1"));
  assert.equal(store.getTicket("t-1")!.status, "cancelled");
  assert.equal(store.listItems("t-1").find((i) => i.kind === "plan")!.meta.state, "cancelled");
});

// ---- step 03: the plan agrees on a check command; checks run after the build; failures loop back ----

test("planning returns structured output: the plan and a proposed check command", async () => {
  const { store, runner, calls, statusIs } = setup(async function* () {
    yield msg({ type: "assistant", message: { content: [{ type: "tool_use", name: "StructuredOutput", input: {} }] }, session_id: "s-1" });
    yield planResult("  npm test  ");
  }, "plan");
  const review = statusIs("plan_review");
  runner.enqueue("t-1", "plan it");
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
  runner.enqueue("t-1", "plan it");
  await review;

  const done = statusIs("done");
  assert.ok(runner.reviewPlan("t-1", true, "", "npm test -- --runInBand"));
  await done;

  assert.equal(calls[1].outputFormat, undefined, "only planning returns structured output");
  assert.match(prompts[1], /npm test -- --runInBand/, "the build run knows which checks will run");
  assert.deepEqual(checkCalls, [{ command: "npm test -- --runInBand", worktree: "/tmp/wt-t-1" }]);
  assert.equal(runner.view(store.getTicket("t-1")!).checkCommand, "npm test -- --runInBand");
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
    runner.enqueue("t-1", "plan it");
    await review;
    const done = statusIs("done");
    runner.reviewPlan("t-1", true, "", edited);
    await done;
    assert.equal(runner.view(store.getTicket("t-1")!).checkCommand, expected);
    assert.equal(checkCalls.length, expected ? 1 : 0);
  }
});

test("spec first: spec → changes → approved spec → plan (same session) → approved plan → build (new session)", async () => {
  let runs = 0;
  const { store, runner, calls, prompts, recorded, statusIs } = setup(async function* () {
    runs++;
    if (runs <= 2) yield specResult(runs === 1 ? SPEC : `${SPEC}\nAC2: add(-1, 1) is 0.`);
    else if (runs === 3) yield planResult("node --test");
    else yield result(0.02);
  }, "spec");

  let review = statusIs("spec_review");
  runner.enqueue("t-1", "spec it");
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
  runner.enqueue("t-1", "spec it");
  await review;
  assert.equal(runner.cancel("t-1"), true);
  assert.equal(store.getTicket("t-1")!.status, "cancelled");
  assert.equal(store.listItems("t-1").find((i) => i.kind === "spec")!.meta.state, "cancelled");
});

// ---- review (step 04) ----
