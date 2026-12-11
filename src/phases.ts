import type { CheckResult } from "./checks.ts";
import { PLAN_TOOLS, REVIEW_TOOLS, TOOLS } from "./permissions.ts";
import type { Phase } from "./store.ts";

/**
 * The process every ticket follows: plan (read-only) → human approves → build.
 * The gate is enforced by the tool list, not by asking the model nicely: in the plan
 * phase Edit, Write and Bash do not exist. The prompts only tell it what we expect.
 */
export const PHASE_TOOLS: Record<Phase | "review", string[]> = { spec: PLAN_TOOLS, plan: PLAN_TOOLS, build: TOOLS, review: REVIEW_TOOLS };

/** The spec: requirement level (what and why), the product side's document. The plan says how. */
export interface SpecOutput {
  spec: string;
}
export const SPEC_SCHEMA = {
  type: "object",
  properties: { spec: { type: "string", description: "The spec, in Markdown" } },
  required: ["spec"],
  additionalProperties: false,
};

export function specPrompt(task: string): string {
  return `You are in the SPEC phase: we agree on the requirements before anyone plans the implementation. You can read the code (to understand today's behavior) but not change it. A human reviews the spec, and only then is an implementation planned.

The spec is the complete answer to "what": every decision about behavior is made here, so later stages only decide how, and a smaller model can build from it. Write at the requirement level: what should be true and why, from the user's or product's point of view. Leave out how it's built (files, functions, libraries): the plan decides that after reading the code, and keeping it out lets the human approve requirements without reviewing design.

The request is the intent, usually a filled-in form: a section per answered field (for a feature: Problem, Proposed outcome, Affected users and systems, Constraints, Open questions; for a bug: what happens, what should happen, how to reproduce it). Keep within any constraints it states. Answer each of its open questions in the spec, asking the human when you can't; carry one into the spec's Open questions only if they leave it open.

Don't guess requirements: a guess here gets built exactly as guessed. If something is unclear or has real options (scope, edge cases, limits, behavior on errors), ask with AskUserQuestion before writing.

Return the spec as structured output: \`spec\`, Markdown with exactly these sections:

## Problem
Who has it, and why it matters. Two or three sentences.

## Requirements
Numbered (R1, R2, ...). Each one a behavior, not a design. Cover errors and edge cases, not only the usual path.

## Acceptance criteria
Numbered (AC1, AC2, ...). Each one checkable: given / when / then, or a concrete example. Together they prove the requirements.

## Non-goals
What this deliberately does not cover. Write "None" if there are none.

## Open questions
Only what the human chose to leave open, or couldn't answer. Write "None" if there are none.

Request:
${task}`;
}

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

/** The reviewer's findings. Blocking ones go back to the build; suggestions are only written down. */
export interface Finding {
  severity: "blocking" | "suggestion";
  file: string;
  title: string;
  detail: string;
}
export interface ReviewOutput {
  summary: string;
  findings: Finding[];
}
export const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "Two or three sentences: does the change do what the spec and plan say?" },
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          severity: { type: "string", enum: ["blocking", "suggestion"] },
          file: { type: "string", description: "Path in the repository, or an empty string if it's about the change as a whole" },
          title: { type: "string", description: "One line" },
          detail: { type: "string", description: "What is wrong, why it matters, and what would fix it" },
        },
        required: ["severity", "file", "title", "detail"],
        additionalProperties: false,
      },
    },
  },
  required: ["summary", "findings"],
  additionalProperties: false,
};

/** What the check sandbox runs commands with on this OS. */
const CHECK_SHELL = process.platform === "win32" ? "cmd.exe" : "bash";

export function planPrompt(task: string): string {
  return `You are in the PLANNING phase. You can read the code but not change it, and a human reviews your plan before any code is written.

Investigate what the task needs, then return two things as structured output: \`plan\` and \`checkCommand\`.

The plan is the hand-off to the build, which may run on a smaller, cheaper model. Make every design decision here, so the builder only follows it: name the files, functions, types and test cases, and say how each one behaves. Leave nothing for the builder to choose.

\`plan\` is Markdown with exactly these sections:

## Goal
One or two sentences.

## Changes
Each file to change or add, in the order to change them, and what changes in it: functions, types or signatures by name, and what each does. Name each test to add and the case it covers.

## Verification
How we will know it works: tests to add or run, commands, what to look at. If there is an approved spec, say which test or check proves each acceptance criterion (AC1, AC2, ...).

## Risks and open questions
Anything the reviewer should decide or watch out for. Write "None" if there are none.

\`checkCommand\` is one ${CHECK_SHELL} command, run from the repository root, that proves the work: this repo's own tests, lint or build, including tests your plan adds. Find it in the build files, README or CI config; the repo may use any language or build tool. After the build, the server runs it automatically, in a sandbox that reaches only the internet hosts the user allowed (often none), with an empty private HOME: assume it can't install or download anything that isn't already there. Use an empty string if there is nothing meaningful to run, and say so in the plan. Don't write one-off inline scripts as the check.

If the task is ambiguous, ask with AskUserQuestion before planning. Be concrete (names, not ideas) and short where the code makes the change obvious.

Task:
${task}`;
}

export function revisePrompt(phase: "spec" | "plan", feedback: string): string {
  const what = phase === "spec" ? "spec" : "plan and check command";
  return `The reviewer asked for changes to the ${phase}:

${feedback}

You are still in the ${phase} phase (read-only). Return the full revised ${what}, in the same structured format.`;
}

/** After the spec is approved, the same session plans its implementation. */
export function planFromSpecPrompt(note: string): string {
  const task = "Plan the implementation of the approved spec above. The requirements are settled; the plan says how. Cover every acceptance criterion.";
  return planPrompt(note ? `${task}\n\nNote from the reviewer:\n${note}` : task);
}

/** What the build starts from: it runs in a new session, so these are all it knows. No spec: the request instead. */
export interface Handoff {
  spec?: string;
  request: string;
  plan: string;
}

export function buildPrompt(note: string, checkCommand: string, h: Handoff): string {
  const checks = checkCommand
    ? `When you finish, the server runs the agreed checks (\`${checkCommand}\`) and sends you any failures. You don't need to run them yourself.`
    : "No automatic checks were agreed for this ticket.";
  const source = h.spec ? "spec" : "request";
  const base = `Implement this approved plan, then summarize what you changed. The ${source} and the plan below are everything decided so far: follow the plan. Where it leaves something open, take the simplest choice that meets the ${source}, and name it in your summary.

<${source}>
${h.spec ?? h.request}
</${source}>

<plan>
${h.plan}
</plan>

${checks}`;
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

Fix the code so the checks pass, then summarize what you changed. Fix the cause, not the checks: changing a test asks the human first, so do it only if you believe the test itself is wrong, and say why in your summary.`;
}

/**
 * The reviewer starts fresh, like the build: the documents and the diff, nothing from the conversations that
 * produced them. A reviewer who watched the build would share its blind spots.
 */
export function reviewPrompt(h: Handoff, diff: string, checkCommand: string): string {
  const source = h.spec ? "spec" : "request";
  const checks = checkCommand ? `The agreed checks (\`${checkCommand}\`) pass.` : "No automatic checks were agreed for this ticket.";
  return `You are reviewing a change before it counts as done. You did not write it. Compare it with the ${source} and the plan below, read the surrounding code where you need to, and report findings. You can't change anything.

Blocking: the change misses or breaks something the ${source} requires (an acceptance criterion, an error case), departs from the plan without reason, has a bug or a security problem, or lacks a test the plan named. Suggestion: anything that would be better but isn't wrong. No findings is a fine answer: don't invent problems, and don't report style the codebase doesn't already follow.

${checks}

<${source}>
${h.spec ?? h.request}
</${source}>

<plan>
${h.plan}
</plan>

<diff>
${diff}
</diff>`;
}

/** The blocking findings, sent back to the build's session. */
export function reviewFixPrompt(findings: Finding[]): string {
  const list = findings.map((f, i) => `${i + 1}. ${f.title}${f.file ? ` (${f.file})` : ""}\n   ${f.detail}`).join("\n");
  return `A reviewer checked your change against the spec and plan and found blocking problems:

${list}

Fix them, then summarize what you changed. If you believe a finding is wrong, don't change code for it: say which and why in your summary. Changing a test asks the human first.`;
}

/** A review as Markdown: the card's text and review.md's sections. */
export function renderReview(r: ReviewOutput): string {
  if (!r.findings.length) return `${r.summary}\n\nNo findings.`;
  const line = (f: Finding) => `- **${f.title}**${f.file ? ` (\`${f.file}\`)` : ""}: ${f.detail}`;
  const group = (sev: Finding["severity"], title: string) => {
    const fs = r.findings.filter((f) => f.severity === sev);
    return fs.length ? `\n\n### ${title}\n\n${fs.map(line).join("\n")}` : "";
  };
  return `${r.summary}${group("blocking", "Blocking")}${group("suggestion", "Suggestions")}`;
}
