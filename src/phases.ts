import { PLAN_TOOLS, TOOLS } from "./permissions.ts";
import type { Phase } from "./store.ts";

/**
 * The process every ticket follows: plan (read-only) → human approves → build.
 * The gate is enforced by the tool list, not by asking the model nicely: in the plan
 * phase Edit, Write and Bash do not exist. The prompts only tell it what we expect.
 */
export const PHASE_TOOLS: Record<Phase, string[]> = { plan: PLAN_TOOLS, build: TOOLS };

export function planPrompt(task: string): string {
  return `You are in the PLANNING phase. You can read the code but not change it, and a human reviews your plan before any code is written.

Investigate what the task needs, then make your final message the plan, in Markdown with exactly these sections:

## Goal
One or two sentences.

## Changes
Each file to change or add, and what changes in it.

## Verification
How we will know it works: tests to add or run, commands, what to look at.

## Risks and open questions
Anything the reviewer should decide or watch out for. Write "None" if there are none.

If the task is ambiguous, ask with AskUserQuestion before planning. Keep the plan short and concrete.

Task:
${task}`;
}

export function revisePrompt(feedback: string): string {
  return `The reviewer asked for changes to the plan:

${feedback}

You are still in the planning phase (read-only). Reply with the full revised plan in the same format.`;
}

export function buildPrompt(note: string): string {
  const base = "The plan is approved. Implement it now, run the verification from the plan where you can, then summarize what you changed.";
  return note ? `${base}\n\nNote from the reviewer:\n${note}` : base;
}
