import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { QueryFn } from "../../src/core/runner.ts";
import type { RunCheck } from "../../src/features/checks/sandbox.ts";
import { evalQuery, loadTasks, parseChoice, runEvals, summarize } from "../../evals/evals.ts";

const TASKS = path.join(import.meta.dirname, "..", "..", "evals", "tasks");
const result = (cost: number) =>
  ({ type: "result", subtype: "success", result: "ok", total_cost_usd: cost, num_turns: 3, session_id: "s" }) as unknown as SDKMessage;

/** A fake agent: `fix` decides whether it repairs add(); each build costs `cost`. */
const agent = (fix: boolean, cost = 0.1): QueryFn => ({ options }) => (async function* () {
  if (fix) fs.writeFileSync(path.join(options.cwd!, "src", "math.js"), "export const add = (a, b) => a + b;\nexport const mul = (a, b) => a * b;\n");
  yield result(cost);
})();

// Without NODE_TEST_CONTEXT: a `node --test` started inside a test run would report to this one and exit 0.
const { NODE_TEST_CONTEXT: _, ...CHILD_ENV } = process.env;
// The hidden tests, run without the sandbox: the real runner's sandbox has its own tests (checks).
const node: RunCheck = async (command, worktree) => {
  try {
    return { exitCode: 0, output: execFileSync("node", ["--test", ".eval-hidden/*.test.js"], { cwd: worktree, encoding: "utf8", stdio: "pipe", env: CHILD_ENV }), timedOut: false, durationMs: 1 };
  } catch (err) {
    return { exitCode: 1, output: String((err as { stdout?: string }).stdout ?? err), timedOut: false, durationMs: 1 };
  }
};

const settings = (query: QueryFn, extra: object = {}) => ({
  tasks: loadTasks(TASKS, ["fix-add"]), choices: [parseChoice("fast/low")], repeat: 1, budgetUsd: 5, runBudgetUsd: 1, maxTurns: 5,
  query, runCheck: node, root: fs.mkdtempSync(path.join(os.tmpdir(), "lab-eval-test-")), ...extra,
});

test("the tasks load, each with a request, a plan, its code and hidden tests", () => {
  const tasks = loadTasks(TASKS);
  assert.ok(tasks.length >= 5);
  for (const t of tasks) assert.ok(t.request && t.plan && fs.existsSync(path.join(t.dir, "hidden")), t.name);
});

test("parseChoice: tier/effort, checked", () => {
  assert.deepEqual(parseChoice("fast/low"), { tier: "fast", effort: "low" });
  assert.deepEqual(parseChoice("strong"), { tier: "strong", effort: "medium" });
  assert.throws(() => parseChoice("huge/low"), /tier/);
  assert.throws(() => parseChoice("fast/extreme"), /effort/);
});

test("a build passes only if the hidden tests pass; the agent never saw them", async () => {
  let saw = true;
  const peek: QueryFn = (args) => ((saw = fs.existsSync(path.join(args.options.cwd!, ".eval-hidden"))), agent(true)(args));
  const [good] = await runEvals(settings(peek));
  assert.equal(saw, false, "no hidden tests in the worktree while the agent works");
  assert.deepEqual([good.passed, good.status, good.costUsd, good.turns, good.task], [true, "done", 0.1, 3, "fix-add"]);
  const [bad] = await runEvals(settings(agent(false)));
  assert.equal(bad.passed, false);
  assert.match(bad.output!, /add sums/);
});

test("the budget: no new build starts once it is spent", async () => {
  const results = await runEvals(settings(agent(true, 1), { repeat: 3, budgetUsd: 1.5 }));
  assert.deepEqual(results.map((r) => r.status), ["done", "done", "skipped"]);
  assert.match(summarize(results), /\| fast\/low \(.+\) \| 2\/2 \| \$1\.000 \| 3\.0 \| \d+s \| 1 \|/);
});

test("evalQuery: Bash only in the SDK's sandbox, and nobody to ask: what the core wouldn't allow is denied", async () => {
  let seen: Options | undefined;
  const wrapped = evalQuery(({ options }) => ((seen = options), (async function* () {})()), { PATH: "/usr/bin" }, "/home/me");
  for await (const _ of wrapped({ prompt: "p", options: { cwd: "/w", tools: ["Bash"], canUseTool: async () => ({ behavior: "allow" }) } })) void _;
  assert.deepEqual(seen!.tools, ["Bash"], "the lab's other options pass through");
  const sandbox = seen!.sandbox!;
  assert.equal(sandbox.enabled, true);
  assert.equal(sandbox.failIfUnavailable, true);
  assert.equal(sandbox.allowUnsandboxedCommands, false);
  assert.deepEqual(sandbox.network?.allowedDomains, []);
  assert.deepEqual(sandbox.filesystem?.denyRead, ["/home/me"]);
  const ask = (tool: string, input: Record<string, unknown>) => seen!.canUseTool!(tool, input, { signal: new AbortController().signal, toolUseID: "t" } as never);
  assert.equal((await ask("Edit", { file_path: "/w/a.js" }))?.behavior, "allow");
  assert.equal((await ask("Edit", { file_path: "/etc/hosts" }))?.behavior, "deny");
  assert.equal((await ask("AskUserQuestion", { questions: [] }))?.behavior, "deny");
});
