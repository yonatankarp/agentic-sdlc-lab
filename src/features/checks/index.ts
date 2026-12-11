import type { FeatureFactory, StepContext } from "../../core/feature.ts";
import { status } from "../../core/statuses.ts";
import type { Item, Ticket } from "../../core/store.ts";
import { fenced, when } from "../artifacts/artifacts.ts";
import { fixPrompt } from "./prompts.ts";
import type { RunCheck } from "./sandbox.ts";
import { changesTest, TEST_PATTERNS } from "./tests.ts";

export interface CheckSettings {
  runCheck: RunCheck;
  /** After this many rounds of "checks failed, agent fixes", the ticket stops and waits for you. */
  maxFixRounds: number;
  /** Files a fix run may change only with your approval (see tests.ts). */
  testPatterns?: RegExp[];
}

/**
 * Step 03: runs the agreed checks after a successful build run. Pass: on to the next step (the review). Fail: the
 * agent gets the output and another run to fix it, until maxFixRounds; then the ticket waits for you. The command
 * is the ticket's check_command column, set when the plan is approved (setCommand). null: none agreed.
 */
export const checks = ({ runCheck, maxFixRounds, testPatterns = TEST_PATTERNS }: CheckSettings): FeatureFactory => (core) => {
  const { store, addItem, setStatus, enqueue } = core;
  const commandOf = (ticketId: string): string | null =>
    (store.db.prepare("SELECT check_command FROM tickets WHERE id = ?").get(ticketId) as { check_command: string | null } | undefined)?.check_command ?? null;

  async function verify({ ticket, job, signal, next }: StepContext): Promise<void> {
    const command = commandOf(ticket.id);
    if (!command) return next();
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
    // The last round gets the model that wrote the plan: one try from the stronger reader.
    enqueue(ticket.id, fixPrompt(command, r), {
      resume: true, fix: true, label: `fix after checks, round ${round}`, counters: { ...job.counters, fixRound: round }, ...(round === maxFixRounds && { modelOf: "plan" }),
    });
  }

  return {
    name: "checks",
    statuses: {
      checking: status("Running", "Running checks", "active", { cancellable: true, afterRestart: "interrupted" }),
      checks_failed: status("Needs you", "Checks failed", "danger", { cancellable: true, resting: true, followUp: true, recorded: true }),
    },
    fields: (t) => ({ checkCommand: commandOf(t.id) }),
    afterBuild: verify,
    // A fix can't make a check pass by weakening it: changing a test asks you.
    decide: ({ tool, input, ticket, job }) =>
      job.fix && changesTest(tool, input, ticket.worktree, testPatterns) ? { ask: "A fix run wants to change a test", how: "asked you (test change)" } : undefined,
    artifacts: (t, items) => ({ "verification.md": renderVerification(t, items) }),
    api: {
      /** The plan's check command as you approved it: "" turns checks off. */
      setCommand: (ticketId: string, command: string) => store.db.prepare("UPDATE tickets SET check_command = ? WHERE id = ?").run(command, ticketId),
    },
  };
};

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
