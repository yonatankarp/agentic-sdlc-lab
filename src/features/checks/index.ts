import type { FeatureFactory, StepContext } from "../../core/feature.ts";
import { status } from "../../core/statuses.ts";
import type { Item, Ticket } from "../../core/store.ts";
import { fenced, when } from "../../core/markdown.ts";
import { fixPrompt } from "./prompts.ts";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { agentSandbox, type RunCheck } from "./sandbox.ts";
import { changesTest, TEST_PATTERNS } from "./tests.ts";

export interface CheckSettings {
  runCheck: RunCheck;
  /** After this many rounds of "checks failed, agent fixes", the ticket stops and waits for you. */
  maxFixRounds: number;
  /** Files a fix run may change only with your approval (see tests.ts). */
  testPatterns?: RegExp[];
  /** The phase whose model runs the last fix round (the one that wrote the plan): one try from a stronger reader. */
  lastRoundModel?: string;
  /** The agent's Bash runs sandboxed, without asking (hosts it may reach: VERIFY_ALLOWED_DOMAINS). None: every command asks. */
  agentSandbox?: { allowedDomains: string[]; env: NodeJS.ProcessEnv; home: string };
}

/**
 * Step 03: runs the agreed checks after a successful build run. Pass: on to the next step (the review). Fail: the
 * agent gets the output and another run to fix it, until maxFixRounds; then the ticket waits for you. The command
 * is the ticket's `checkCommand` field (the plan's, as you approved it). None: nothing to run.
 */
export const checks = ({ runCheck, maxFixRounds, testPatterns = TEST_PATTERNS, lastRoundModel, agentSandbox: box }: CheckSettings): FeatureFactory => (core) => {
  const { addItem, setStatus, enqueue } = core;

  async function verify({ ticket, job, signal, next }: StepContext): Promise<void> {
    const command = core.view(ticket).checkCommand; // agreed with the plan (gates); none: nothing to run
    if (typeof command !== "string" || !command) return next();
    const fixRound = job.counters.fixRound ?? 0;
    setStatus(ticket.id, "checking");
    const r = await runCheck(command, ticket.worktree, ticket.repo, signal);
    if (signal.aborted) return void setStatus(ticket.id, "cancelled");
    const passed = r.exitCode === 0 && !r.timedOut;
    const meta = { command, passed, exitCode: r.exitCode, timedOut: r.timedOut, durationMs: r.durationMs, fixRound };
    addItem(ticket.id, { kind: "check", text: r.output.slice(-16_000), meta });
    if (passed) return next();
    if (fixRound >= maxFixRounds) return void setStatus(ticket.id, "checks_failed");
    const round = fixRound + 1;
    enqueue(ticket.id, fixPrompt(command, r), {
      resume: true, fix: true, label: `fix after checks, round ${round}`, counters: { ...job.counters, fixRound: round }, ...(round === maxFixRounds && lastRoundModel && { modelOf: lastRoundModel }),
    });
  }

  return {
    name: "checks",
    statuses: {
      checking: status("Running", "Running checks", "active", { cancellable: true, afterRestart: "interrupted" }),
      checks_failed: status("Needs you", "Checks failed", "danger", { cancellable: true, resting: true, followUp: true, recorded: true }),
    },
    afterBuild: verify,
    // Bash in the sandbox the checks use, for phases that have it (the build and its fixes; plan and review don't).
    session: ({ ticket, job, phase }) => box && phase.tools.includes("Bash") ? {
      sandbox: agentSandbox({
        ...box,
        cwd: ticket.worktree,
        readable: [path.join(fs.realpathSync(ticket.repo), ".git")], // a worktree's git data lives in the repo's: git status works
        readOnly: [
          // The worktree's `.git` file says where its git data is, and the lab runs git there unsandboxed (the audit
          // commit, ship): pointed at a config of the agent's making, that would run anything (core.fsmonitor).
          path.join(ticket.worktree, ".git"),
          // A fix can't weaken a test from Bash either: the tests are read-only (leaving the sandbox asks you).
          ...(job.fix ? testFiles(ticket.worktree, testPatterns) : []),
        ],
        unsandboxed: true,
      }),
    } : undefined,
    // A fix can't make a check pass by weakening it: changing a test asks you.
    decide: ({ tool, input, ticket, job }) =>
      job.fix && changesTest(tool, input, ticket.worktree, testPatterns) ? { ask: "A fix run wants to change a test", how: "asked you (test change)" } : undefined,
    artifacts: (t, items) => ({ "verification.md": renderVerification(t, items) }),
  };
};

/** The worktree's test files, as absolute paths: tracked, and new ones the build wrote (not yet committed). */
function testFiles(worktree: string, patterns: RegExp[]): string[] {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: worktree, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter(Boolean);
  return files.filter((f) => patterns.some((re) => re.test(f))).map((f) => path.join(worktree, f));
}

/** verification.md: every check run and its result. */
export function renderVerification(t: Ticket, items: Item[]): string | null {
  const checks = items.filter((i) => i.kind === "check");
  if (!checks.length) return null;
  const out = [`# Verification: ${t.title}`, "", "| # | Time | Round | Result | Exit | Duration |", "|---|---|---|---|---|---|"];
  checks.forEach((c, i) => {
    const m = c.meta;
    const result = m.passed ? "passed" : m.timedOut ? "timed out" : "failed";
    out.push(`| ${i + 1} | ${when(c.ts)} | ${m.fixRound ? `after fix ${m.fixRound}` : "build"} | ${result} | ${m.exitCode ?? "-"} | ${(Number(m.durationMs) / 1000).toFixed(1)}s |`);
  });
  checks.forEach((c, i) => {
    out.push("", `## Run ${i + 1}`, "", `Command: \`${c.meta.command}\``, "", "End of the output:", "", fenced(c.text || "(no output)"));
  });
  return out.join("\n") + "\n";
}
