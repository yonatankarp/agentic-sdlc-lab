import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { createCheckRunner } from "../src/features/checks/sandbox.ts";
import { evalQuery, loadTasks, parseChoice, runEvals, summarize } from "./evals.ts";

// npm run eval -- --models fast/low,balanced/medium --repeat 2 --budget 3
// Real API calls: it costs money. Never part of npm test or CI.

const { values } = parseArgs({
  options: {
    models: { type: "string", default: "balanced/medium" }, // tier/effort, comma-separated
    tasks: { type: "string", default: "" }, // task folder names, comma-separated; empty: all
    repeat: { type: "string", default: "1" },
    budget: { type: "string", default: "2" }, // dollars for the whole run
    "run-budget": { type: "string", default: "0.5" }, // dollars for one build
    "max-turns": { type: "string", default: "30" },
    keep: { type: "boolean", default: false }, // keep the worktrees to look at
  },
});
const num = (name: string, v: string) => {
  const n = Number(v);
  if (!(n > 0)) throw new Error(`--${name} must be a positive number`);
  return n;
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lab-eval-"));
const tasks = loadTasks(path.join(import.meta.dirname, "tasks"), values.tasks ? values.tasks.split(",") : []);
const choices = values.models.split(",").map((m) => parseChoice(m.trim()));
const repeat = num("repeat", values.repeat);
const budgetUsd = num("budget", values.budget);
console.log(`${tasks.length} tasks × ${choices.length} models × ${repeat}: at most ${tasks.length * choices.length * repeat} builds, stopping at $${budgetUsd}.`);

const results = await runEvals({
  tasks, choices, repeat, budgetUsd,
  runBudgetUsd: num("run-budget", values["run-budget"]),
  maxTurns: num("max-turns", values["max-turns"]),
  query: evalQuery(query),
  // The hidden tests run where the lab's checks run: sandboxed, no network, the eval's own data folder.
  runCheck: await createCheckRunner({ dataDir: path.join(root, "data"), allowedDomains: [], timeoutMs: 120_000 }),
  root,
  env: process.env,
  log: console.log,
});

console.log(`\n${summarize(results)}\n`);
const out = path.join(import.meta.dirname, "results", `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`);
console.log(`Results: ${path.relative(process.cwd(), out)}`);
if (values.keep) console.log(`Worktrees: ${root}`);
else fs.rmSync(root, { recursive: true, force: true }); // only the temp folder made above
