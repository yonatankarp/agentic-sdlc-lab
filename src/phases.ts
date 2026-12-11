import type { CheckResult } from "./checks.ts";
import { PLAN_TOOLS, TOOLS } from "./permissions.ts";
import type { Phase } from "./store.ts";

/**
 * The process every ticket follows: plan (read-only) → human approves → build.
 * The gate is enforced by the tool list, not by asking the model nicely: in the plan
 * phase Edit, Write and Bash do not exist. The prompts only tell it what we expect.
 */
export const PHASE_TOOLS: Record<Phase, string[]> = { plan: PLAN_TOOLS, build: TOOLS };

/** What a planning run returns, as structured output: parsed by the SDK, not dug out of Markdown. */
export interface PlanOutput {
  plan: string;
  checkCommand: string;
}
export const PLAN_SCHEMA = {
  type: "object",
  properties: {
    plan: { type: "string", description: "The plan, in Markdown" },
    checkCommand: { type: "string", description: "One shell command that proves the work, or an empty string" },
  },
  required: ["plan", "checkCommand"],
  additionalProperties: false,
};

/** What the check sandbox runs commands with on this OS. */
const CHECK_SHELL = process.platform === "win32" ? "cmd.exe" : "bash";

export function planPrompt(task: string): string {
  return `You are in the PLANNING phase. You can read the code but not change it, and a human reviews your plan before any code is written.

Investigate what the task needs, then return two things as structured output: \`plan\` and \`checkCommand\`.

\`plan\` is Markdown with exactly these sections:

## Goal
One or two sentences.

## Changes
Each file to change or add, and what changes in it.

## Verification
How we will know it works: tests to add or run, commands, what to look at.

## Risks and open questions
Anything the reviewer should decide or watch out for. Write "None" if there are none.

\`checkCommand\` is one ${CHECK_SHELL} command, run from the repository root, that proves the work: this repo's own tests, lint or build, including tests your plan adds. Find it in the build files, README or CI config; the repo may use any language or build tool. After the build, the server runs it automatically, in a sandbox that reaches only the internet hosts the user allowed (often none), with an empty private HOME: assume it can't install or download anything that isn't already there. Use an empty string if there is nothing meaningful to run, and say so in the plan. Don't write one-off inline scripts as the check.

If the task is ambiguous, ask with AskUserQuestion before planning. Keep the plan short and concrete.

Task:
${task}`;
}

export function revisePrompt(feedback: string): string {
  return `The reviewer asked for changes to the plan:

${feedback}

You are still in the planning phase (read-only). Return the full revised plan and check command, in the same structured format.`;
}

export function buildPrompt(note: string, checkCommand: string): string {
  const checks = checkCommand
    ? `When you finish, the server runs the agreed checks (\`${checkCommand}\`) and sends you any failures. You don't need to run them yourself.`
    : "No automatic checks were agreed for this ticket.";
  const base = `The plan is approved. Implement it now, then summarize what you changed.\n\n${checks}`;
  return note ? `${base}\n\nNote from the reviewer:\n${note}` : base;
}

/** How much check output goes back to the agent: the end, where the failures usually are. */
const FIX_OUTPUT = 8_000;

export function fixPrompt(command: string, r: CheckResult): string {
  const why = r.timedOut ? "timed out" : `failed with exit code ${r.exitCode}`;
  return `The checks (\`${command}\`) ${why}. The end of the output:

\`\`\`
${r.output.slice(-FIX_OUTPUT)}
\`\`\`

Fix the code so the checks pass, then summarize what you changed. Fix the cause, not the checks: if you believe a check itself is wrong, you may change it, but say so and why in your summary.`;
}
