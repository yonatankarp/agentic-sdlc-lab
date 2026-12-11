import { randomUUID } from "node:crypto";
import type { EventEmitter } from "node:events";
import type { Options, PermissionResult, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { RunCheck } from "./checks.ts";
import { modelFor } from "./models.ts";
import { decide } from "./permissions.ts";
import {
  buildPrompt, fixPrompt, PHASE_TOOLS, PLAN_SCHEMA, planFromSpecPrompt, revisePrompt, SPEC_SCHEMA,
  type PlanOutput, type SpecOutput,
} from "./phases.ts";
import type { Item, ItemKind, Phase, Status, Store, Ticket } from "./store.ts";

/** Same shape as the SDK's query(), so tests can pass a fake. */
export type QueryFn = (args: { prompt: string; options: Options }) => AsyncIterable<SDKMessage>;

/** The human's reply to a pending request: approve/deny a tool, or answer the agent's questions. */
export interface Answer {
  allow: boolean;
  answers?: Record<string, string>;
  message?: string;
}

export interface RunnerDeps {
  store: Store;
  events: EventEmitter;
  query: QueryFn;
  maxTurns: number;
  maxBudgetUsd: number;
  runCheck: RunCheck;
  /** After this many rounds of "checks failed, agent fixes", the ticket stops and waits for you. */
  maxFixRounds: number;
  /** Writes and commits the ticket's audit artifacts (see artifacts.ts). */
  recordArtifacts: (ticketId: string, milestone: string) => void;
}

interface Job {
  ticketId: string;
  prompt: string;
  resume: boolean;
  fixRound: number; // 0 for runs you started; n for the agent's nth attempt to fix failing checks
}

interface Pending {
  ticketId: string;
  tool: string;
  input: Record<string, unknown>;
  settle: (result: PermissionResult, state: string, extra?: Record<string, unknown>) => void;
}

type NewItem = { kind: ItemKind; text: string; meta: Record<string, unknown> };

export type Runner = ReturnType<typeof createRunner>;

/**
 * Runs one ticket at a time (shortcut: serial queue, a later step adds a concurrency limit).
 * Emits "ticket" (Ticket), "item" (Item) and "delta" ({ticketId, kind, text}) on `events`.
 */
const RECORDED = ["done", "failed", "cancelled", "checks_failed"];
const OUTPUT_SCHEMA: Partial<Record<Phase, Record<string, unknown>>> = { spec: SPEC_SCHEMA, plan: PLAN_SCHEMA };

export function createRunner({ store, events, query, maxTurns, maxBudgetUsd, runCheck, maxFixRounds, recordArtifacts }: RunnerDeps) {
  const queue: Job[] = [];
  const pending = new Map<string, Pending>();
  let active: { ticketId: string; abort: AbortController } | null = null;

  const setStatus = (id: string, status: Status) => events.emit("ticket", store.updateTicket(id, { status }));

  function addItem(ticketId: string, { kind, text, meta }: NewItem, id: string = randomUUID()): Item {
    const item = { id, ticketId, kind, text, meta, ts: Date.now() };
    store.saveItem(item);
    events.emit("item", item);
    return item;
  }

  /** The audit trail must never take a ticket down: a failure to record becomes a visible error card. */
  function record(ticketId: string, milestone: string): void {
    try {
      recordArtifacts(ticketId, milestone);
    } catch (err) {
      addItem(ticketId, { kind: "error", text: `Could not record the audit artifacts: ${err instanceof Error ? err.message : err}`, meta: {} });
    }
  }

  function enqueue(ticketId: string, prompt: string, resume: boolean, fixRound = 0): void {
    queue.push({ ticketId, prompt, resume, fixRound });
    setStatus(ticketId, "queued");
    pump();
  }

  function pump(): void {
    if (!active && queue.length) void run(queue.shift()!);
  }

  async function run(job: Job): Promise<void> {
    const ticket = store.getTicket(job.ticketId)!;
    const abort = new AbortController();
    active = { ticketId: ticket.id, abort };
    setStatus(ticket.id, "running");
    let sessionId = ticket.sessionId;
    const fresh = !(job.resume && ticket.sessionId);
    // The SDK reports cost per session. A new session starts from what the ticket has spent so far.
    const priorCost = fresh ? ticket.costUsd : ticket.priorCostUsd;
    if (fresh) store.updateTicket(ticket.id, { priorCostUsd: priorCost });
    const { tier, effort, model } = modelFor(ticket.models, ticket.phase, job.fixRound, maxFixRounds);
    const ran = { tier, effort, model }; // on every result and document card: what did this
    let gotResult = false;
    let builtOk = false;
    let failure: string | null = null;

    try {
      const messages = query({
        prompt: job.prompt,
        options: {
          cwd: ticket.worktree,
          model,
          effort,
          resume: fresh ? undefined : ticket.sessionId!,
          tools: PHASE_TOOLS[ticket.phase],
          permissionMode: "default",
          // No user/project settings: their allow-rules would be checked before canUseTool and skip our gate.
          settingSources: [],
          // Only the MCP servers we pass (none). Without this the session also gets the account's claude.ai
          // connectors (mail, drive...): more tools to approve by mistake, and ~60k extra tokens of context.
          strictMcpConfig: true,
          mcpServers: {},
          // Spec and plan runs end in structured output: the document (and, for the plan, the check command).
          outputFormat: OUTPUT_SCHEMA[ticket.phase] && { type: "json_schema", schema: OUTPUT_SCHEMA[ticket.phase]! },
          canUseTool: (tool, input, { signal }) =>
            decide(tool, input, ticket.worktree) === "allow"
              ? Promise.resolve({ behavior: "allow" })
              : ask(ticket.id, tool, input, signal),
          includePartialMessages: true,
          maxTurns,
          maxBudgetUsd,
          abortController: abort,
        },
      });

      for await (const msg of messages) {
        if ("session_id" in msg && msg.session_id && msg.session_id !== sessionId) {
          sessionId = msg.session_id;
          store.updateTicket(ticket.id, { sessionId });
        }
        const delta = toDelta(msg);
        if (delta) events.emit("delta", { ticketId: ticket.id, ...delta });
        // A spec or plan run that succeeds ends in a document for review, not in "Completed."
        const docReady = msg.type === "result" && msg.subtype === "success" && ticket.phase !== "build";
        for (const item of toItems(msg)) {
          if (docReady && item.kind === "result") continue;
          addItem(ticket.id, item.kind === "result" || item.kind === "error" ? { ...item, meta: { ...item.meta, ...ran } } : item);
        }
        if (msg.type === "result") {
          gotResult = true;
          // total_cost_usd already includes earlier turns of a resumed session, so assign rather than add.
          store.updateTicket(ticket.id, { costUsd: priorCost + msg.total_cost_usd });
          if (docReady && ticket.phase === "spec") {
            // The run ends at the spec; approving starts a new run in the same session, which plans.
            const out = (msg.structured_output ?? {}) as Partial<SpecOutput>;
            const text = (typeof out.spec === "string" ? out.spec : msg.result).trim() || "(The agent returned no spec text.)";
            addItem(ticket.id, { kind: "spec", text, meta: { state: "pending", costUsd: msg.total_cost_usd, turns: msg.num_turns, ...ran } });
            setStatus(ticket.id, "spec_review");
          } else if (docReady) {
            // The run ends at the plan; approving starts the build in a new session, from the documents.
            const out = (msg.structured_output ?? {}) as Partial<PlanOutput>;
            const text = (typeof out.plan === "string" ? out.plan : msg.result).trim() || "(The agent returned no plan text.)";
            const checkCommand = typeof out.checkCommand === "string" ? out.checkCommand.trim() : "";
            addItem(ticket.id, { kind: "plan", text, meta: { state: "pending", checkCommand, costUsd: msg.total_cost_usd, turns: msg.num_turns, ...ran } });
            setStatus(ticket.id, "plan_review");
          } else if (msg.subtype === "success") {
            builtOk = true; // checks run after the stream ends
          } else {
            setStatus(ticket.id, "failed");
          }
        }
      }
      if (!gotResult) failure = "Agent stopped without a result.";
      if (builtOk) await verify(store.getTicket(ticket.id)!, job.fixRound, abort.signal);
    } catch (err) {
      // After an error result the SDK also throws; the result item already says what went wrong.
      if (!gotResult) failure = err instanceof Error ? err.message : String(err);
    } finally {
      active = null;
      for (const p of pending.values()) {
        if (p.ticketId === ticket.id) p.settle({ behavior: "deny", message: "The run ended." }, "expired");
      }
      if (abort.signal.aborted && !gotResult) {
        setStatus(ticket.id, "cancelled");
      } else if (failure) {
        addItem(ticket.id, { kind: "error", text: failure, meta: {} });
        setStatus(ticket.id, "failed");
      }
      const status = store.getTicket(ticket.id)!.status;
      if (RECORDED.includes(status)) record(ticket.id, status.replace("_", " "));
      pump();
    }
  }

  /**
   * Runs the agreed checks after a successful build run. Pass: done. Fail: the agent gets the output
   * and another run to fix it, until maxFixRounds; then the ticket waits for you.
   */
  async function verify(ticket: Ticket, fixRound: number, signal: AbortSignal): Promise<void> {
    const command = ticket.checkCommand;
    if (!command) return void setStatus(ticket.id, "done");
    setStatus(ticket.id, "checking");
    const r = await runCheck(command, ticket.worktree, signal);
    if (signal.aborted) return void setStatus(ticket.id, "cancelled");
    const passed = r.exitCode === 0 && !r.timedOut;
    const meta = { command, passed, exitCode: r.exitCode, timedOut: r.timedOut, durationMs: r.durationMs, fixRound };
    addItem(ticket.id, { kind: "check", text: r.output.slice(-16_000), meta });
    if (passed) setStatus(ticket.id, "done");
    else if (fixRound >= maxFixRounds) setStatus(ticket.id, "checks_failed");
    else enqueue(ticket.id, fixPrompt(command, r), true, fixRound + 1);
  }

  /** Parks the agent until the human answers via answer(); the abort signal (cancel) settles it too. */
  function ask(ticketId: string, tool: string, input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionResult> {
    const id = randomUUID();
    const request = addItem(ticketId, { kind: "request", text: describe(tool, input), meta: { tool, input, state: "pending" } }, id);
    setStatus(ticketId, "needs_input");

    return new Promise((resolve) => {
      const onAbort = () => settle({ behavior: "deny", message: "The run was cancelled." }, "expired");
      function settle(result: PermissionResult, state: string, extra: Record<string, unknown> = {}) {
        if (!pending.delete(id)) return;
        signal.removeEventListener("abort", onAbort);
        addItem(ticketId, { kind: "request", text: request.text, meta: { ...request.meta, ...extra, state } }, id);
        const stillWaiting = [...pending.values()].some((p) => p.ticketId === ticketId);
        if (active?.ticketId === ticketId && !signal.aborted && !stillWaiting) setStatus(ticketId, "running");
        resolve(result);
      }
      pending.set(id, { ticketId, tool, input, settle });
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  function answer(requestId: string, a: Answer): boolean {
    const p = pending.get(requestId);
    if (!p) return false;
    if (!a.allow) {
      p.settle({ behavior: "deny", message: a.message || "The user denied this." }, "denied");
    } else if (p.tool === "AskUserQuestion") {
      // The tool expects answers keyed by the exact question text.
      const answers: Record<string, string> = {};
      const questions = Array.isArray(p.input.questions) ? p.input.questions : [];
      for (const q of questions) {
        const key = q?.question;
        if (typeof key === "string" && typeof a.answers?.[key] === "string") answers[key] = a.answers[key];
      }
      p.settle({ behavior: "allow", updatedInput: { ...p.input, answers } }, "answered", { answers });
    } else {
      p.settle({ behavior: "allow" }, "approved");
    }
    return true;
  }

  /**
   * Your verdict on the spec or the plan: approve (optionally with a note) or send it back with feedback.
   * Spec approved → the same session plans. Plan approved → a new session builds from the spec and plan
   * alone (maybe on a cheaper model: what the plan didn't write down is lost), with the check command as you
   * edited it; none sent (an old tab, curl) means the one the plan proposed, and "" turns checks off.
   */
  function review(kind: "spec" | "plan", ticketId: string, approve: boolean, feedback: string, edited?: string): boolean {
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
      const items = store.listItems(ticketId);
      const doc = (kind: string) => items.findLast((i) => i.kind === kind)?.text;
      const handoff = { spec: doc("spec"), request: store.getTicket(ticketId)!.prompt, plan: doc("plan") ?? "" };
      enqueue(ticketId, buildPrompt(feedback, checkCommand, handoff), false);
    }
    return true;
  }

  function setDocState(ticketId: string, kind: "spec" | "plan", state: string, feedback = "", extra: Record<string, unknown> = {}): void {
    const doc = store.listItems(ticketId).findLast((i) => i.kind === kind);
    if (doc) addItem(ticketId, { ...doc, meta: { ...doc.meta, ...extra, state, feedback } }, doc.id);
  }

  function cancel(ticketId: string): boolean {
    const status = store.getTicket(ticketId)?.status;
    // Resting states: nothing runs, so there's nothing to abort.
    if (status === "spec_review" || status === "plan_review" || status === "checks_failed") {
      if (status !== "checks_failed") setDocState(ticketId, status === "spec_review" ? "spec" : "plan", "cancelled");
      setStatus(ticketId, "cancelled");
      record(ticketId, "cancelled");
      return true;
    }
    if (active?.ticketId === ticketId) {
      active.abort.abort();
      return true;
    }
    const i = queue.findIndex((j) => j.ticketId === ticketId);
    if (i < 0) return false;
    queue.splice(i, 1);
    setStatus(ticketId, "cancelled");
    record(ticketId, "cancelled");
    return true;
  }

  const reviewSpec = (ticketId: string, approve: boolean, feedback: string) => review("spec", ticketId, approve, feedback);
  const reviewPlan = (ticketId: string, approve: boolean, feedback: string, edited?: string) =>
    review("plan", ticketId, approve, feedback, edited);
  return { enqueue, answer, reviewSpec, reviewPlan, cancel, addItem, record };
}

/** Completed content blocks become stored items. Partial deltas are not stored (see toDelta). */
export function toItems(msg: SDKMessage): NewItem[] {
  if (msg.type === "assistant") {
    const out: NewItem[] = [];
    for (const block of msg.message.content as any[]) {
      if (block.type === "text" && block.text) out.push({ kind: "assistant", text: block.text, meta: {} });
      else if (block.type === "thinking" && block.thinking) out.push({ kind: "thinking", text: block.thinking, meta: {} });
      // AskUserQuestion shows up as a request item instead, StructuredOutput as the plan.
      else if (block.type === "tool_use" && block.name !== "AskUserQuestion" && block.name !== "StructuredOutput")
        out.push({ kind: "tool", text: describe(block.name, block.input), meta: { tool: block.name, input: block.input } });
    }
    return out;
  }
  if (msg.type === "result") {
    const meta = { costUsd: msg.total_cost_usd, turns: msg.num_turns };
    return msg.subtype === "success"
      ? [{ kind: "result", text: "Completed.", meta }] // msg.result repeats the last assistant text, which is already shown
      : [{ kind: "error", text: `${msg.subtype}: ${msg.errors?.join("; ") || "no details"}`, meta }];
  }
  return [];
}

/** Token-by-token text for the live view. Sent over SSE only, never written to the database. */
export function toDelta(msg: SDKMessage): { kind: "assistant" | "thinking"; text: string } | null {
  if (msg.type !== "stream_event") return null;
  const ev = msg.event as any;
  if (ev.type !== "content_block_delta") return null;
  if (ev.delta?.type === "text_delta") return { kind: "assistant", text: ev.delta.text };
  if (ev.delta?.type === "thinking_delta") return { kind: "thinking", text: ev.delta.thinking };
  return null;
}

export function describe(tool: string, input: any): string {
  if (tool === "AskUserQuestion") {
    const qs = Array.isArray(input?.questions) ? input.questions : [];
    return qs.map((q: any) => q?.question).filter(Boolean).join(" / ") || "The agent has a question";
  }
  const detail = input?.command ?? input?.file_path ?? input?.pattern ?? input?.path ?? "";
  return detail ? `${tool}: ${String(detail).slice(0, 200)}` : tool;
}
