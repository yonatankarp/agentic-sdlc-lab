import { renderReview, type ReviewOutput, reviewFixPrompt, reviewPrompt } from "../phases.ts";
import type { Ticket } from "../store.ts";
import { type Core, handoff } from "./core.ts";

export interface ReviewSettings {
  maxRounds: number;
  /** The ticket's change, without the audit trail. */
  diff: (ticket: Ticket) => string;
}

/**
 * Step 04: after the checks pass, a reviewer in a new session reads the change. Blocking findings go back to the
 * build's session, at most maxRounds times; then the ticket waits for you. No reviewer (tests): a passing build is done.
 */
export function createReview(core: Core, reviewer: ReviewSettings | undefined) {
  const { addItem, setStatus, enqueue, store } = core;
  return {
    /** The checks passed (or there are none): queue the reviewer on the change. Nothing changed: nothing to review. */
    start(ticket: Ticket, reviewRound: number): void {
      if (!reviewer) return void setStatus(ticket.id, "done");
      let diff: string;
      try {
        diff = reviewer.diff(ticket);
      } catch (err) {
        addItem(ticket.id, { kind: "error", text: `Could not collect the change for review: ${err instanceof Error ? err.message : err}`, meta: {} });
        return void setStatus(ticket.id, "review_failed");
      }
      if (!diff.trim()) return void setStatus(ticket.id, "done");
      enqueue(ticket.id, reviewPrompt(handoff(store, ticket.id), diff, ticket.checkCommand ?? ""), false, 0, { phase: "review", reviewRound });
    },

    /** The reviewer's verdict. Blocking findings go back to the build's session, until maxRounds; then it waits for you. */
    reviewed(ticketId: string, output: unknown, reviewRound: number, meta: Record<string, unknown>): void {
      const out = output as Partial<ReviewOutput> | undefined;
      if (typeof out?.summary !== "string" || !Array.isArray(out.findings)) {
        addItem(ticketId, { kind: "error", text: "The reviewer returned no findings list.", meta });
        return void setStatus(ticketId, "review_failed");
      }
      const review = { summary: out.summary, findings: out.findings };
      const blocking = review.findings.filter((f) => f.severity === "blocking");
      addItem(ticketId, { kind: "review", text: renderReview(review), meta: { ...meta, round: reviewRound + 1, findings: review.findings, blocking: blocking.length } });
      if (!blocking.length) setStatus(ticketId, "done");
      else if (reviewRound >= reviewer!.maxRounds) setStatus(ticketId, "review_failed");
      else enqueue(ticketId, reviewFixPrompt(blocking), true, 0, { reviewRound: reviewRound + 1, fix: true });
    },
  };
}
