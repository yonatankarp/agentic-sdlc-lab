import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import type { RunCheck } from "../../../src/features/checks/sandbox.ts";
import { PASS, FAIL, setup, result } from "../../lab.ts";

test("no agreed command: the build finishes without checks", async () => {
  const { runner, checkCalls, statusIs } = setup(async function* () {
    yield result(0.01);
  }, "build", { checkCommand: "" });
  const done = statusIs("done");
  runner.enqueue("t-1", "build", { resume: true });
  await done;
  assert.equal(checkCalls.length, 0);
});

test("failing checks go back to the agent, which fixes them in the same session", async () => {
  const { store, runner, calls, prompts, checkCalls, statusIs } = setup(async function* () {
    yield result(0.01);
  }, "build", { checkCommand: "npm test", checks: [FAIL, FAIL, PASS] });
  const done = statusIs("done");
  runner.enqueue("t-1", "build", { resume: true });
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
  runner.enqueue("t-1", "build");
  await waiting;
  assert.deepEqual(calls.map((c) => c.model), ["sonnet", "sonnet", "opus"], "build, fix 1, fix 2 (the last)");
  assert.deepEqual(calls.map((c) => c.resume), [undefined, "s-1", "s-1"], "fixes stay in the build's session");
});

test("after maxFixRounds failed fixes the ticket waits for you; a message starts a fresh round", async () => {
  const { runner, calls, checkCalls, statusIs, store } = setup(async function* () {
    yield result(0.01);
  }, "build", { checkCommand: "npm test", checks: [FAIL], maxFixRounds: 2 });
  let waiting = statusIs("checks_failed");
  runner.enqueue("t-1", "build", { resume: true });
  await waiting;
  assert.equal(checkCalls.length, 3, "the first check, then one after each of 2 fixes");
  assert.equal(calls.length, 3);

  waiting = statusIs("checks_failed");
  runner.enqueue("t-1", "The fixture path is wrong, look at test/setup.ts", { resume: true }); // what a follow-up message does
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
  runner.enqueue("t-1", "build", { resume: true });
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
  runner.enqueue("t-1", "build", { resume: true });
  await running;
  assert.equal(store.getTicket("t-1")!.status, "checking");
  assert.ok(runner.cancel("t-1"));
  await cancelled;
  assert.ok(!store.listItems("t-1").some((i) => i.kind === "check"), "a killed check is not a result");
});
