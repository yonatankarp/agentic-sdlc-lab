import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { FeatureFactory } from "../../src/core/feature.ts";
import { createLab, type QueryFn } from "../../src/core/runner.ts";
import { status } from "../../src/core/statuses.ts";
import { openStore, type Ticket } from "../../src/core/store.ts";

// Step 06f: the core runs tickets without knowing any feature, and a feature plugs in without editing the core.

const result = (cost = 0.01) =>
  ({ type: "result", subtype: "success", result: "ok", total_cost_usd: cost, num_turns: 1, session_id: "s-1" }) as unknown as SDKMessage;
const once: QueryFn = () => (async function* () { yield result(); })();

function ticket(id: string, phase = "build"): Ticket {
  const model = { tier: "balanced" as const, effort: "medium" as const, model: "sonnet" };
  return { id, repo: "/r", title: "t", prompt: "p", models: { build: model, triage: model }, status: "queued", phase, branch: "b", worktree: "/w", sessionId: null, costUsd: 0, priorCostUsd: 0, createdAt: 0 };
}

const settledAs = (events: EventEmitter, status: string) =>
  new Promise<void>((resolve) => events.on("ticket", (t: Ticket) => t.status === status && resolve()));

test("no features: a ticket is a build run that ends done, and only the core's statuses exist", async () => {
  const store = openStore(":memory:");
  const events = new EventEmitter();
  const lab = createLab({ store, events, query: once, maxTurns: 1, maxBudgetUsd: 1 });
  assert.deepEqual(Object.keys(lab.statuses), ["queued", "running", "needs_input", "done", "failed", "interrupted", "cancelled"]);
  assert.deepEqual(lab.begin(ticket("x"), { prompt: "p", body: {} }), { phase: "build", prompt: "p" });
  store.createTicket(ticket("t-1"));
  const done = settledAs(events, "done");
  lab.enqueue("t-1", "p");
  await done;
  assert.deepEqual(store.listItems("t-1").map((i) => i.kind), ["result"]);
  assert.deepEqual(lab.routes(), []);
  assert.throws(() => lab.core.setStatus("t-1", "spec_review"), /No feature registers the status "spec_review"/);
});

test("a feature from outside the core: its phase, status, fields, route and hooks, in order", async () => {
  const store = openStore(":memory:");
  const events = new EventEmitter();
  const seen: string[] = [];
  // Everything about "triage" lives here, in the test: nothing under src/ names it.
  const triage: FeatureFactory = (core) => ({
    name: "triage",
    statuses: { triaged: status("Needs you", "Triaged", "attention", { resting: true, cancellable: true }) },
    phases: [{
      name: "triage", order: 5, tools: ["Read"], model: { tier: "fast", effort: "low" },
      onSuccess: (run) => core.setStatus(run.ticket.id, "triaged"),
    }],
    begin: (_t, { prompt }) => ({ phase: "triage", prompt: `Triage: ${prompt}` }),
    fields: () => ({ severity: "low" }),
    routes: [{ method: "GET", path: "/api/triage", handle: () => ({ ok: true }) }],
    on: {
      milestone: (_id, name) => seen.push(`milestone ${name}`),
      settled: (_id, s) => seen.push(`settled ${s}`),
      cancelling: (_id, s) => seen.push(`cancelling ${s}`),
    },
  });
  const lab = createLab({ store, events, query: once, maxTurns: 1, maxBudgetUsd: 1, features: [triage] });

  assert.deepEqual(Object.keys(lab.core.models.defaults), ["triage", "build"], "phases in their order");
  assert.equal(lab.routes()[0].path, "/api/triage");
  assert.deepEqual(lab.begin(ticket("x"), { prompt: "p", body: {} }), { phase: "triage", prompt: "Triage: p" });

  store.createTicket(ticket("t-1", "triage"));
  assert.equal(lab.view(store.getTicket("t-1")!).severity, "low");
  const triaged = settledAs(events, "triaged");
  lab.enqueue("t-1", "Triage: p");
  await triaged;
  await new Promise((r) => setImmediate(r)); // the run's end (shortcut: a cancel before it is recorded twice, as before 06f)
  assert.deepEqual(store.listItems("t-1").map((i) => i.kind), [], "a phase with its own end says no \"Completed.\"");
  assert.ok(lab.cancel("t-1"), "a resting status of a feature is cancelled right away");
  assert.deepEqual(seen, ["settled triaged", "cancelling triaged", "milestone cancelled", "settled cancelled"]);

  store.createTicket({ ...ticket("t-2"), phase: "build" });
  const done = settledAs(events, "done");
  lab.enqueue("t-2", "p");
  await done;
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen.slice(-2), ["milestone done", "settled done"], "the milestone (the audit commit) before settled (ship)");
});

test("a phase no installed feature runs fails its ticket (never a build with write tools); the queue goes on", async () => {
  const store = openStore(":memory:");
  const events = new EventEmitter();
  const tools: (string[] | undefined)[] = [];
  const query: QueryFn = ({ options }) => (tools.push(options.tools as string[]), once({ prompt: "", options }));
  const lab = createLab({ store, events, query, maxTurns: 1, maxBudgetUsd: 1, features: [(core) => ({ name: "broken", on: { runStart: () => { throw new Error("boom"); } } })] });
  store.createTicket(ticket("t-spec", "spec")); // gates isn't installed
  store.createTicket({ ...ticket("t-2"), models: {} }); // from before the build had a model of its own
  const failed = settledAs(events, "failed");
  const done = settledAs(events, "done");
  lab.enqueue("t-spec", "p");
  lab.enqueue("t-2", "p");
  await Promise.all([failed, done]);
  assert.match(store.listItems("t-spec").find((i) => i.kind === "error")!.text, /No installed feature runs the "spec" phase/);
  assert.equal(tools.length, 1, "only the build ran");
  assert.equal(store.listItems("t-2").at(-1)!.meta.model, "sonnet", "no model on the ticket: today's default");
});

test("session additions: features' instructions, skills and tools reach the SDK; none leaves the options as they were", async () => {
  const runOnce = async (features: FeatureFactory[]) => {
    const store = openStore(":memory:");
    const events = new EventEmitter();
    const seen: Record<string, unknown>[] = [];
    const query: QueryFn = ({ options }) => (seen.push(options as Record<string, unknown>), once({ prompt: "", options }));
    const lab = createLab({ store, events, query, maxTurns: 1, maxBudgetUsd: 1, features });
    store.createTicket(ticket("t-1"));
    const done = settledAs(events, "done");
    lab.enqueue("t-1", "p");
    await done;
    return seen[0];
  };
  const plain = await runOnce([]);
  assert.equal(plain.systemPrompt, undefined, "no system prompt: the SDK's empty one, as before");
  assert.equal(plain.skills, undefined);
  assert.equal(plain.plugins, undefined);
  assert.deepEqual(plain.settingSources, [], "never the repo's settings");

  const a: FeatureFactory = () => ({ name: "a", session: () => ({ instructions: "Use tabs." }) });
  const b: FeatureFactory = () => ({ name: "b", session: () => ({ instructions: "Say hi.", skills: ["repo:x"], plugins: [{ type: "local", path: "/p" }], tools: ["Skill", "Read"] }) });
  const broken: FeatureFactory = () => ({ name: "broken", session: () => { throw new Error("boom"); } });
  const added = await runOnce([a, broken, b]);
  assert.equal(added.systemPrompt, "Use tabs.\n\nSay hi.", "in feature order; a failing feature is left out, not fatal");
  assert.deepEqual(added.skills, ["repo:x"]);
  assert.deepEqual(added.plugins, [{ type: "local", path: "/p" }]);
  assert.ok(Array.isArray(added.tools) && (added.tools as string[]).includes("Skill") && (added.tools as string[]).filter((t) => t === "Read").length === 1);
  assert.deepEqual(added.settingSources, []);
});
