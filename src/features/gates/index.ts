import type { SDKResultSuccess } from "@anthropic-ai/claude-agent-sdk";
import type { FeatureFactory, Run } from "../../core/feature.ts";
import { status } from "../../core/statuses.ts";
import type { Item, Ticket } from "../../core/store.ts";
import { when } from "../../core/markdown.ts";
import { buildPrompt, handoff, PLAN_SCHEMA, planFromSpecPrompt, planPrompt, type PlanOutput, revisePrompt, SPEC_SCHEMA, specPrompt, type SpecOutput } from "./prompts.ts";
import { approvalRoutes } from "./routes.ts";

type Doc = "spec" | "plan";

/** The spec and plan phases can look but not touch: nothing here writes or runs commands. */
export const PLAN_TOOLS = ["Read", "Glob", "Grep", "AskUserQuestion"];
const strong = { tier: "strong", effort: "high" }; // a strong model decides what and how; a cheaper one builds

/**
 * Steps 02 and 03c: a ticket starts with a spec (what and why) or a plan (how), read-only, and each waits for you.
 * Approve it (optionally with a note) or send it back with feedback. Spec approved → the same session plans. Plan
 * approved → a new session builds from the spec and plan alone (maybe on a cheaper model: what the plan didn't
 * write down is lost), with the check command as you edited it; none sent (an old tab, curl) means the one the plan
 * proposed, and "" turns checks off.
 */
export const gates = (): FeatureFactory => (core) => {
  const { store, addItem, setStatus, enqueue, milestone } = core;
  // The check command the plan agreed (check_command, since migration 4): null until a plan is approved, "" for none.
  const checkCommandOf = (ticketId: string): string | null =>
    (store.db.prepare("SELECT check_command FROM tickets WHERE id = ?").get(ticketId) as { check_command: string | null } | undefined)?.check_command ?? null;

  function setDocState(ticketId: string, kind: Doc, state: string, feedback = "", extra: Record<string, unknown> = {}): void {
    const doc = store.listItems(ticketId).findLast((i) => i.kind === kind);
    if (doc) addItem(ticketId, { ...doc, meta: { ...doc.meta, ...extra, state, feedback } }, doc.id);
  }

  /** A spec or plan run succeeded: its document waits for your review. */
  function documentReady(kind: Doc) {
    return (run: Run, msg: SDKResultSuccess): void => {
      const ticketId = run.ticket.id;
      const meta = { state: "pending", costUsd: msg.total_cost_usd, turns: msg.num_turns, ...run.model };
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
        addItem(ticketId, { kind: "plan", text, meta: { state: "pending", checkCommand, costUsd: meta.costUsd, turns: meta.turns, ...run.model } });
        setStatus(ticketId, "plan_review");
      }
    };
  }

  /** Your verdict on the spec or the plan. False: it isn't waiting for one. */
  function decide(kind: Doc, ticketId: string, approve: boolean, feedback: string, edited?: string): boolean {
    if (store.getTicket(ticketId)?.status !== `${kind}_review`) return false;
    if (!approve) {
      setDocState(ticketId, kind, "changes_requested", feedback);
      addItem(ticketId, { kind: "user", text: feedback, meta: {} });
      enqueue(ticketId, revisePrompt(kind, feedback), { resume: true });
      return true;
    }
    const approved = feedback ? `Approved the ${kind}.\n\n${feedback}` : `Approved the ${kind}.`;
    if (kind === "spec") {
      setDocState(ticketId, "spec", "approved", feedback);
      store.updateTicket(ticketId, { phase: "plan" });
      addItem(ticketId, { kind: "user", text: approved, meta: {} });
      milestone(ticketId, "spec approved");
      enqueue(ticketId, planFromSpecPrompt(feedback), { resume: true });
    } else {
      const proposed = store.listItems(ticketId).findLast((i) => i.kind === "plan")?.meta.checkCommand;
      const checkCommand = edited ?? (typeof proposed === "string" ? proposed : "");
      setDocState(ticketId, "plan", "approved", feedback, { checkCommand });
      store.updateTicket(ticketId, { phase: "build" });
      store.db.prepare("UPDATE tickets SET check_command = ? WHERE id = ?").run(checkCommand, ticketId);
      addItem(ticketId, { kind: "user", text: approved, meta: {} });
      milestone(ticketId, "plan approved");
      enqueue(ticketId, buildPrompt(feedback, checkCommand, handoff(store, ticketId)));
    }
    return true;
  }

  return {
    name: "gates",
    statuses: {
      spec_review: status("Needs you", "Approve spec", "attention", { cancellable: true, resting: true }),
      plan_review: status("Needs you", "Approve plan", "attention", { cancellable: true, resting: true }),
    },
    phases: [
      { name: "spec", order: 10, tools: PLAN_TOOLS, model: strong, schema: SPEC_SCHEMA, onSuccess: documentReady("spec") },
      { name: "plan", order: 20, tools: PLAN_TOOLS, model: strong, schema: PLAN_SCHEMA, onSuccess: documentReady("plan") },
    ],
    // Requirements first unless you untick it (small fixes): then the plan.
    begin: (_ticket, { prompt, body }) => (body.specFirst !== false ? { phase: "spec", prompt: specPrompt(prompt) } : { phase: "plan", prompt: planPrompt(prompt) }),
    routes: approvalRoutes(core, decide),
    on: {
      cancelling: (ticketId, s) => {
        if (s === "spec_review" || s === "plan_review") setDocState(ticketId, s === "spec_review" ? "spec" : "plan", "cancelled");
      },
    },
    // The plan's check command, as you approved it: what checks runs and the reviewer is told about.
    fields: (t) => ({ checkCommand: checkCommandOf(t.id) }),
    api: {
      /** What a new session starts from: the approved spec (or the request) and the plan. */
      handoff: (ticketId: string) => handoff(store, ticketId),
      reviewSpec: (ticketId: string, approve: boolean, feedback: string) => decide("spec", ticketId, approve, feedback),
      reviewPlan: (ticketId: string, approve: boolean, feedback: string, edited?: string) => decide("plan", ticketId, approve, feedback, edited),
    },
    artifacts: (t, items) => ({ "spec.md": renderDoc(t, items, "spec"), "plan.md": renderDoc(t, items, "plan") }),
  };
};

/** spec.md (requirements: what and why) or plan.md (implementation: how), with the revision history. */
export function renderDoc(t: Ticket, items: Item[], kind: "spec" | "plan"): string | null {
  const plans = items.filter((i) => i.kind === kind);
  if (!plans.length) return null;
  const current = plans.at(-1)!;
  const state = String(current.meta.state);
  const name = kind === "spec" ? "Spec" : "Plan";
  const out = [`# ${name}: ${t.title}`, "", "| | |", "|---|---|", `| Ticket | \`${t.id}\` |`, `| State | ${state.replace("_", " ")} |`];
  if (kind === "plan") {
    const command = typeof current.meta.checkCommand === "string" ? current.meta.checkCommand : "";
    out.push(`| Checks | ${command ? `\`${command.replace(/\|/g, "\\|")}\`` : "none"} |`);
  }
  out.push(`| Versions | ${plans.length} |`);
  if (current.meta.feedback) out.push("", "## Note from the reviewer", "", String(current.meta.feedback));
  out.push("", `## ${name}`, "", current.text);
  if (plans.length > 1) {
    out.push("", "## Earlier versions", "");
    plans.slice(0, -1).forEach((p, i) => {
      out.push(`### Version ${i + 1}: ${String(p.meta.state).replace("_", " ")}, ${when(p.ts)}`, "");
      if (p.meta.feedback) out.push(`Feedback: ${p.meta.feedback}`, "");
      out.push(`<details><summary>${name} text</summary>`, "", p.text, "", "</details>", "");
    });
  }
  return out.join("\n") + "\n";
}

