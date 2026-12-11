import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { openStore, type Ticket } from "../../../src/core/store.ts";
import { createTicket, makeLab, MODELS, PASS, FAIL, setup, result, planResult } from "../../lab.ts";

test("artifacts are recorded when the plan is approved and when the ticket stops, not on every run", async () => {
  let runs = 0;
  const { runner, recorded, statusIs } = setup(async function* () {
    runs++;
    yield runs === 1 ? planResult("npm test") : result(0.01);
  }, "plan", { checks: [FAIL, PASS] });
  const review = statusIs("plan_review");
  runner.enqueue("t-1", "plan it");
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
  const runner = makeLab({
    store, events, runCheck: async () => PASS,
    record: () => { throw new Error("disk full"); },
    query: () => (async function* () { yield result(0.01); })(),
  });
  createTicket(store, { id: "t-1", repo: "/tmp/repo", baseBranch: "main", prUrl: null, title: "t", prompt: "p", models: MODELS, status: "queued", phase: "build", branch: "b", worktree: "/tmp/w", sessionId: null, checkCommand: "", costUsd: 0, priorCostUsd: 0, createdAt: 0 });
  const done = new Promise<void>((r) => events.on("ticket", (t: Ticket) => t.status === "done" && r()));
  runner.enqueue("t-1", "go", { resume: true });
  await done;
  await new Promise((r) => setImmediate(r));
  assert.equal(store.getTicket("t-1")!.status, "done");
  assert.match(store.listItems("t-1").find((i) => i.kind === "error")!.text, /audit artifacts: disk full/);
});
