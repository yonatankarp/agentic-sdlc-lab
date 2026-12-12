import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { TIERS, EFFORTS, type Effort, type Tier } from "../src/core/models.ts";
import { decide } from "../src/core/permissions.ts";
import { createLab, type QueryFn } from "../src/core/runner.ts";
import { openStore, type Ticket } from "../src/core/store.ts";
import { createWorktree } from "../src/core/worktree.ts";
import { toolchainDirs, type RunCheck } from "../src/features/checks/sandbox.ts";
import { buildPrompt } from "../src/features/gates/prompts.ts";

// Step 06b: an eval runs the lab's build on a small task, then a test the agent never saw decides if it worked.
// This folder is a composition root like src/server.ts: it may name features (the build prompt, the check sandbox).

export interface Task {
  name: string;
  title: string;
  request: string;
  /** The approved plan the build starts from, as on a real ticket. */
  plan: string;
  /** The task's folder: repo/ (the code the agent gets) and hidden/ (the tests that judge it). */
  dir: string;
}

/** Where the hidden tests go after the build, and how they run (in the check sandbox). */
export const HIDDEN_DIR = ".eval-hidden";
export const HIDDEN_CHECK = `node --test "${HIDDEN_DIR}/*.test.js"`;

export function loadTasks(root: string, only: string[] = []): Task[] {
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && (!only.length || only.includes(e.name)))
    .map((e) => {
      const dir = path.join(root, e.name);
      const t = JSON.parse(fs.readFileSync(path.join(dir, "task.json"), "utf8"));
      for (const k of ["title", "request", "plan"]) if (typeof t[k] !== "string" || !t[k]) throw new Error(`${e.name}/task.json: "${k}" is missing`);
      for (const d of ["repo", "hidden"]) if (!fs.existsSync(path.join(dir, d))) throw new Error(`${e.name}: no ${d}/ folder`);
      return { name: e.name, title: t.title, request: t.request, plan: t.plan, dir };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** "fast/low" → a tier and an effort, checked. */
export function parseChoice(text: string): { tier: Tier; effort: Effort } {
  const [tier, effort = "medium"] = text.split("/");
  if (!TIERS.includes(tier as Tier)) throw new Error(`"${text}": the tier must be one of ${TIERS.join(", ")}`);
  if (!EFFORTS.includes(effort as Effort)) throw new Error(`"${text}": the effort must be one of ${EFFORTS.join(", ")}`);
  return { tier: tier as Tier, effort: effort as Effort };
}

/**
 * The SDK's query, for an eval: nobody is there to approve, so
 * - Bash runs only inside the SDK's sandbox (no network, writes only in the worktree, home unreadable but for
 *   toolchains), and a sandboxed command needs no approval;
 * - anything else the core's rule doesn't allow is denied, with a note, instead of waiting for an answer.
 * Every other option is the lab's own.
 */
export function evalQuery(query: QueryFn, env: NodeJS.ProcessEnv = process.env, home = os.homedir()): QueryFn {
  return ({ prompt, options }) => {
    const cwd = options.cwd!;
    const sandbox: Options["sandbox"] = {
      enabled: true,
      failIfUnavailable: true, // no sandbox on this machine: the run fails instead of running commands unsandboxed
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      network: { strictAllowlist: true, allowedDomains: [] },
      filesystem: { denyRead: [home], allowRead: [cwd, ...toolchainDirs(env, home)] },
      credentials: { preset: "standard" },
    };
    return query({
      prompt,
      options: {
        ...options,
        sandbox,
        canUseTool: async (tool, input) =>
          decide(tool, input, cwd) === "allow"
            ? { behavior: "allow", updatedInput: input }
            : { behavior: "deny", message: "This is an unattended eval run: nobody can approve this. Work inside the repository with the tools you have; Bash runs sandboxed without asking." },
      },
    });
  };
}

export interface RunResult {
  task: string;
  tier: Tier;
  effort: Effort;
  model: string;
  /** How the build ended: done, failed, or skipped (the budget ran out before it started). */
  status: string;
  /** The hidden tests passed. */
  passed: boolean;
  costUsd: number;
  turns: number;
  seconds: number;
  /** The hidden tests' output, when they failed. */
  output?: string;
}

export interface EvalSettings {
  tasks: Task[];
  choices: { tier: Tier; effort: Effort }[];
  repeat: number;
  /** No new run starts once this much is spent. */
  budgetUsd: number;
  /** Each run's own cap (the lab's MAX_BUDGET_USD). */
  runBudgetUsd: number;
  maxTurns: number;
  query: QueryFn;
  runCheck: RunCheck;
  /** Scratch folder for the task repos and worktrees. */
  root: string;
  env?: Record<string, string | undefined>;
  log?: (line: string) => void;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

/** A fresh git repo with the task's code, committed. */
function taskRepo(task: Task, at: string): string {
  fs.cpSync(path.join(task.dir, "repo"), at, { recursive: true });
  git(at, "init", "-q", "-b", "main");
  git(at, "add", "-A");
  git(at, "-c", "user.name=eval", "-c", "user.email=eval@example.invalid", "commit", "-qm", "task");
  return at;
}

/** The statuses a build ends in (nobody can answer, so it never waits in needs_input). */
const ENDED = ["done", "failed", "cancelled", "interrupted"];

export async function runEvals(s: EvalSettings): Promise<RunResult[]> {
  const log = s.log ?? (() => {});
  const store = openStore(":memory:");
  const events = new EventEmitter();
  const lab = createLab({ store, events, query: s.query, maxTurns: s.maxTurns, maxBudgetUsd: s.runBudgetUsd, env: s.env ?? {} });
  const settled = (id: string) => new Promise<Ticket>((resolve) => {
    const on = (t: Ticket) => t.id === id && ENDED.includes(t.status) && (events.off("ticket", on), resolve(t));
    events.on("ticket", on);
  });
  const results: RunResult[] = [];
  let spent = 0;
  let n = 0;
  for (const choice of s.choices) {
    const model = lab.core.models.tiers[choice.tier];
    for (const task of s.tasks) {
      for (let r = 0; r < s.repeat; r++) {
        const base = { task: task.name, ...choice, model, passed: false, costUsd: 0, turns: 0, seconds: 0 };
        if (spent >= s.budgetUsd) {
          results.push({ ...base, status: "skipped" });
          continue;
        }
        const id = `e-${++n}`;
        const repo = taskRepo(task, path.join(s.root, id, "repo"));
        const { branch, worktree } = createWorktree(repo, path.join(s.root, id, "wt"), id, task.title);
        store.createTicket({
          id, repo, title: task.title, prompt: task.request, models: { build: { ...choice, model } }, status: "queued", phase: "build",
          branch, worktree, sessionId: null, costUsd: 0, priorCostUsd: 0, createdAt: Date.now(),
        });
        const started = Date.now();
        const done = settled(id);
        lab.enqueue(id, buildPrompt("", "", { request: task.request, plan: task.plan }), { phase: "build" });
        const t = await done;
        const seconds = Math.round((Date.now() - started) / 1000);
        const result = store.listItems(id).findLast((i) => i.kind === "result");
        const turns = Number(result?.meta.turns ?? 0);
        // The hidden tests arrive only now, so the agent never saw them; they run in the check sandbox.
        fs.rmSync(path.join(worktree, HIDDEN_DIR), { recursive: true, force: true });
        fs.cpSync(path.join(task.dir, "hidden"), path.join(worktree, HIDDEN_DIR), { recursive: true });
        const check = await s.runCheck(HIDDEN_CHECK, worktree, repo, new AbortController().signal);
        const passed = t.status === "done" && check.exitCode === 0 && !check.timedOut;
        spent += t.costUsd;
        results.push({ ...base, status: t.status, passed, costUsd: t.costUsd, turns, seconds, ...(!passed && { output: check.output.slice(-2000) }) });
        log(`${passed ? "PASS" : "FAIL"} ${task.name} ${choice.tier}/${choice.effort} (${model}): ${t.status}, $${t.costUsd.toFixed(3)}, ${turns} turns, ${seconds}s; spent $${spent.toFixed(2)} of $${s.budgetUsd}`);
      }
    }
  }
  return results;
}

/** One row per model choice: passes, mean cost, turns and time of the runs that happened. */
export function summarize(results: RunResult[]): string {
  const rows = new Map<string, RunResult[]>();
  for (const r of results) rows.set(`${r.tier}/${r.effort} (${r.model})`, [...(rows.get(`${r.tier}/${r.effort} (${r.model})`) ?? []), r]);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const lines = ["| Model | Passed | Mean cost | Mean turns | Mean time | Skipped |", "|---|---|---|---|---|---|"];
  for (const [name, rs] of rows) {
    const ran = rs.filter((r) => r.status !== "skipped");
    lines.push(`| ${name} | ${ran.filter((r) => r.passed).length}/${ran.length} | $${mean(ran.map((r) => r.costUsd)).toFixed(3)} | ${mean(ran.map((r) => r.turns)).toFixed(1)} | ${Math.round(mean(ran.map((r) => r.seconds)))}s | ${rs.length - ran.length} |`);
  }
  return lines.join("\n");
}
