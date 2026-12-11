import type { SDKResultSuccess } from "@anthropic-ai/claude-agent-sdk";
import type { FeatureFactory, Run, StepContext } from "../../core/feature.ts";
import { status } from "../../core/statuses.ts";
import type { Item, Ticket } from "../../core/store.ts";
import { when } from "../../core/markdown.ts";
import { type Handoff, renderReview, REVIEW_SCHEMA, type ReviewOutput, reviewFixPrompt, reviewPrompt } from "./prompts.ts";

/** The reviewer reads code and nothing else: no Bash, no questions (it reports, the build fixes). */
export const REVIEW_TOOLS = ["Read", "Glob", "Grep"];

export interface ReviewSettings {
  maxRounds: number;
  /** The ticket's change, without the audit trail. */
  diff: (ticket: Ticket) => string;
}

/**
 * Step 04: after the checks pass, a reviewer in a session of its own reads the change. Blocking findings go back to
 * the build's session, at most maxRounds times; then the ticket waits for you. Not installed: a passing build is done.
 */
export const review = ({ maxRounds, diff }: ReviewSettings): FeatureFactory => (core) => {
  const { addItem, setStatus, enqueue, store } = core;

  /** The checks passed (or there are none): queue the reviewer on the change. Nothing changed: nothing to review. */
  function start({ ticket, job, next }: StepContext): void | Promise<void> {
    let change: string;
    try {
      change = diff(ticket);
    } catch (err) {
      addItem(ticket.id, { kind: "error", text: `Could not collect the change for review: ${err instanceof Error ? err.message : err}`, meta: {} });
      return void setStatus(ticket.id, "review_failed");
    }
    if (!change.trim()) return next();
    const round = job.counters.reviewRound ?? 0;
    const checkCommand = String(core.view(ticket).checkCommand ?? ""); // the plan's, if there was one
    // The spec and plan to judge against (gates'); without them, the request.
    const docs = core.feature<{ handoff: (id: string) => Handoff }>("gates")?.handoff(ticket.id) ?? { request: ticket.prompt, plan: "" };
    enqueue(ticket.id, reviewPrompt(docs, change, checkCommand), { phase: "review", label: `review, round ${round + 1}`, counters: { reviewRound: round } });
  }

  /** The reviewer's verdict. Blocking findings go back to the build's session, until maxRounds; then it waits for you. */
  function reviewed(run: Run, msg: SDKResultSuccess): void | Promise<void> {
    const { ticket, job } = run;
    const round = job.counters.reviewRound ?? 0;
    const meta = { costUsd: msg.total_cost_usd, turns: msg.num_turns, ...run.model };
    const out = msg.structured_output as Partial<ReviewOutput> | undefined;
    if (typeof out?.summary !== "string" || !Array.isArray(out.findings)) {
      addItem(ticket.id, { kind: "error", text: "The reviewer returned no findings list.", meta });
      return void setStatus(ticket.id, "review_failed");
    }
    const result = { summary: out.summary, findings: out.findings };
    const blocking = result.findings.filter((f) => f.severity === "blocking");
    addItem(ticket.id, { kind: "review", text: renderReview(result), meta: { ...meta, round: round + 1, findings: result.findings, blocking: blocking.length } });
    if (!blocking.length) return core.continueAfter("review", { ticket: store.getTicket(ticket.id)!, job, signal: run.signal });
    if (round >= maxRounds) return void setStatus(ticket.id, "review_failed");
    enqueue(ticket.id, reviewFixPrompt(blocking), { resume: true, fix: true, label: `fix after review ${round + 1}`, counters: { reviewRound: round + 1 } });
  }

  return {
    name: "review",
    statuses: {
      reviewing: status("Running", "In review", "active", { step: "review", cancellable: true, afterRestart: "interrupted" }),
      review_failed: status("Needs you", "Review failed", "danger", { step: "review", cancellable: true, resting: true, followUp: true, recorded: true }),
    },
    phases: [{
      name: "review", order: 40, tools: REVIEW_TOOLS, model: { tier: "strong", effort: "high" }, modelFallback: "plan", // tickets from 03e: the plan's, the other strong-model reader
      schema: REVIEW_SCHEMA, ownSession: true, running: "reviewing", failed: "review_failed", onSuccess: reviewed,
    }],
    afterBuild: start,
    artifacts: (t, items) => ({ "review.md": renderReviews(t, items) }),
  };
};

/** review.md: every review round, newest last, each with its findings as the reviewer wrote them. */
export function renderReviews(t: Ticket, items: Item[]): string | null {
  const reviews = items.filter((i) => i.kind === "review");
  if (!reviews.length) return null;
  const out = [`# Review: ${t.title}`, "", "| | |", "|---|---|", `| Ticket | \`${t.id}\` |`, `| Rounds | ${reviews.length} |`];
  for (const r of reviews) {
    const verdict = Number(r.meta.blocking) ? `${r.meta.blocking} blocking, sent back to the build` : "passed";
    out.push("", `## Round ${r.meta.round}: ${verdict}`, "", `${when(r.ts)} · ${r.meta.tier} (${r.meta.effort}), ${r.meta.model}`, "", r.text);
  }
  return out.join("\n") + "\n";
}

