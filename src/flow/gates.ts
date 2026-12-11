import type { SDKResultSuccess } from "@anthropic-ai/claude-agent-sdk";
import { buildPrompt, planFromSpecPrompt, type PlanOutput, revisePrompt, type SpecOutput } from "../phases.ts";
import { type Core, handoff } from "./core.ts";

type Doc = "spec" | "plan";

/**
 * Steps 02 and 03c: a spec or plan run ends in a document that waits for you. Approve it (optionally with a note)
 * or send it back with feedback. Spec approved → the same session plans. Plan approved → a new session builds from
 * the spec and plan alone (maybe on a cheaper model: what the plan didn't write down is lost), with the check
 * command as you edited it; none sent (an old tab, curl) means the one the plan proposed, and "" turns checks off.
 */
export function createGates(core: Core) {
  const { store, addItem, setStatus, record, enqueue } = core;

  function setDocState(ticketId: string, kind: Doc, state: string, feedback = "", extra: Record<string, unknown> = {}): void {
    const doc = store.listItems(ticketId).findLast((i) => i.kind === kind);
    if (doc) addItem(ticketId, { ...doc, meta: { ...doc.meta, ...extra, state, feedback } }, doc.id);
  }

  return {
    setDocState,

    /** A spec or plan run succeeded: its document waits for your review. */
    documentReady(ticketId: string, kind: Doc, msg: SDKResultSuccess, ran: Record<string, unknown>): void {
      const meta = { state: "pending", costUsd: msg.total_cost_usd, turns: msg.num_turns, ...ran };
      if (kind === "spec") {
        // The run ends at the spec; approving starts a new run in the same session, which plans.
        const out = (msg.structured_output ?? {}) as Partial<SpecOutput>;
        const text = (typeof out.spec === "string" ? out.spec : msg.result).trim() || "(The agent returned no spec text.)";
        addItem(ticketId, { kind: "spec", text, meta });
        setStatus(ticketId, "spec_review");
      } else {
        // The run ends at the plan; approving starts the build in a new session, from the documents.
        const out = (msg.structured_output ?? {}) as Partial<PlanOutput>;
        const text = (typeof out.plan === "string" ? out.plan : msg.result).trim() || "(The agent returned no plan text.)";
        const checkCommand = typeof out.checkCommand === "string" ? out.checkCommand.trim() : "";
        addItem(ticketId, { kind: "plan", text, meta: { state: "pending", checkCommand, costUsd: meta.costUsd, turns: meta.turns, ...ran } });
        setStatus(ticketId, "plan_review");
      }
    },

    /** Your verdict on the spec or the plan. False: it isn't waiting for one. */
    decide(kind: Doc, ticketId: string, approve: boolean, feedback: string, edited?: string): boolean {
      if (store.getTicket(ticketId)?.status !== `${kind}_review`) return false;
      if (!approve) {
        setDocState(ticketId, kind, "changes_requested", feedback);
        addItem(ticketId, { kind: "user", text: feedback, meta: {} });
        enqueue(ticketId, revisePrompt(kind, feedback), true);
        return true;
      }
      const approved = feedback ? `Approved the ${kind}.\n\n${feedback}` : `Approved the ${kind}.`;
      if (kind === "spec") {
        setDocState(ticketId, "spec", "approved", feedback);
        store.updateTicket(ticketId, { phase: "plan" });
        addItem(ticketId, { kind: "user", text: approved, meta: {} });
        record(ticketId, "spec approved");
        enqueue(ticketId, planFromSpecPrompt(feedback), true);
      } else {
        const proposed = store.listItems(ticketId).findLast((i) => i.kind === "plan")?.meta.checkCommand;
        const checkCommand = edited ?? (typeof proposed === "string" ? proposed : "");
        setDocState(ticketId, "plan", "approved", feedback, { checkCommand });
        store.updateTicket(ticketId, { phase: "build", checkCommand });
        addItem(ticketId, { kind: "user", text: approved, meta: {} });
        record(ticketId, "plan approved");
        enqueue(ticketId, buildPrompt(feedback, checkCommand, handoff(store, ticketId)), false);
      }
      return true;
    },
  };
}
