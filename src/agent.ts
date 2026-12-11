import { randomUUID } from "node:crypto";
import type { EventEmitter } from "node:events";
import type { Options, PermissionResult, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { RunCheck } from "./checks.ts";
import { modelFor } from "./models.ts";
import { changesTest, decide } from "./permissions.ts";
import {
  buildPrompt, fixPrompt, PHASE_TOOLS, PLAN_SCHEMA, planFromSpecPrompt, renderReview, REVIEW_SCHEMA, reviewFixPrompt,
  reviewPrompt, revisePrompt, SPEC_SCHEMA, type Handoff, type PlanOutput, type ReviewOutput, type SpecOutput,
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
  /**
   * After the checks pass, a reviewer in a new session reads the change. Blocking findings go back to the build,
   * at most maxRounds times, then the ticket waits for you. Without this (tests) a passing build is done.
   */
  review?: { maxRounds: number; diff: (ticket: Ticket) => string };
  /** Files a fix run may change only with your approval (see permissions.ts). */
  testPatterns?: RegExp[];
  /** A run ended done and was recorded (step 05: the shipper opens a PR). */
  onDone?: (ticketId: string) => void;
}

interface Job {
  ticketId: string;
  prompt: string;
  resume: boolean;
  fixRound: number; // 0 for runs you started; n for the agent's nth attempt to fix failing checks
  reviewRound: number; // reviews that sent the work back so far, since you last started it
  fix: boolean; // a run fixing failing checks or review findings: changing a test asks you
  phase?: "review"; // the reviewer's run; otherwise the ticket's phase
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
const RECORDED = ["done", "failed", "cancelled", "checks_failed", "review_failed"];
const OUTPUT_SCHEMA: Partial<Record<Phase | "review", Record<string, unknown>>> = { spec: SPEC_SCHEMA, plan: PLAN_SCHEMA, review: REVIEW_SCHEMA };

export function createRunner(deps: RunnerDeps) {
  const { store, events, query, maxTurns, maxBudgetUsd, runCheck, maxFixRounds, recordArtifacts, review: reviewer, testPatterns = [] } = deps;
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

  function enqueue(ticketId: string, prompt: string, resume: boolean, fixRound = 0, more: Partial<Pick<Job, "reviewRound" | "fix" | "phase">> = {}): void {
    queue.push({ ticketId, prompt, resume, fixRound, reviewRound: 0, fix: fixRound > 0, ...more });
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
    const phase = job.phase ?? ticket.phase;
    // The review is a session of its own on the side: the build's session (which fix runs resume) stays the ticket's.
    const side = phase === "review";
    setStatus(ticket.id, side ? "reviewing" : "running");
    let sessionId = ticket.sessionId;
    const fresh = side || !(job.resume && ticket.sessionId);
    // The SDK reports cost per session. A new session starts from what the ticket has spent so far.
    const priorCost = fresh ? ticket.costUsd : ticket.priorCostUsd;
    if (fresh && !side) store.updateTicket(ticket.id, { priorCostUsd: priorCost });
    const { tier, effort, model } = modelFor(ticket.models, phase, job.fixRound, maxFixRounds);
    const ran = { tier, effort, model }; // on every result and document card: what did this
    // For the Debug tab: how each tool call was allowed (tools the SDK allows itself, like Read, never ask), and one
    // item per run, written at its start (what it could use) and again at its end (what it took).
    const decisions = new Map<string, string>();
    const decided = (id: string, how: string) => (r: PermissionResult) => (decisions.set(id, r.behavior === "allow" ? how : `${how}: denied`), r);
    const runId = randomUUID();
    const runMeta: Record<string, unknown> = {
      phase,
      run: side ? `review, round ${job.reviewRound + 1}` : job.fix ? (job.reviewRound ? `fix after review ${job.reviewRound}` : `fix after checks, round ${job.fixRound}`) : phase,
      fresh,
      ...ran,
    };
    const sessionCostBefore = fresh ? 0 : ticket.costUsd - ticket.priorCostUsd; // total_cost_usd counts the whole session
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
          tools: PHASE_TOOLS[phase],
          permissionMode: "default",
          // No user/project settings: their allow-rules would be checked before canUseTool and skip our gate.
          settingSources: [],
          // Only the MCP servers we pass (none). Without this the session also gets the account's claude.ai
          // connectors (mail, drive...): more tools to approve by mistake, and ~60k extra tokens of context.
          strictMcpConfig: true,
          mcpServers: {},
          // Spec and plan runs end in structured output: the document (and, for the plan, the check command).
          outputFormat: OUTPUT_SCHEMA[phase] && { type: "json_schema", schema: OUTPUT_SCHEMA[phase]! },
          canUseTool: (tool, input, { signal, toolUseID }) =>
            job.fix && changesTest(tool, input, ticket.worktree, testPatterns)
              ? ask(ticket.id, tool, input, signal, "A fix run wants to change a test").then(decided(toolUseID, "asked you (test change)"))
              : decide(tool, input, ticket.worktree) === "allow"
                ? Promise.resolve({ behavior: "allow" as const }).then(decided(toolUseID, "allowed by rule"))
                : ask(ticket.id, tool, input, signal).then(decided(toolUseID, "asked you")),
          includePartialMessages: true,
          maxTurns,
          maxBudgetUsd,
          abortController: abort,
        },
      });

      for await (const msg of messages) {
        if (!side && "session_id" in msg && msg.session_id && msg.session_id !== sessionId) {
          sessionId = msg.session_id;
          store.updateTicket(ticket.id, { sessionId });
        }
        if (msg.type === "system" && msg.subtype === "init") {
          Object.assign(runMeta, { sessionId: msg.session_id, tools: msg.tools, skills: msg.skills, slashCommands: msg.slash_commands, mcpServers: (msg.mcp_servers ?? []).map((s) => s.name), sdkModel: msg.model });
          addItem(ticket.id, { kind: "run", text: String(runMeta.run), meta: runMeta }, runId);
        }
        if (msg.type === "result") {
          const u = msg.usage as any;
          Object.assign(runMeta, {
            subtype: msg.subtype, turns: msg.num_turns, durationMs: msg.duration_ms, apiMs: msg.duration_api_ms, costUsd: msg.total_cost_usd - sessionCostBefore,
            tokens: { input: u?.input_tokens ?? 0, output: u?.output_tokens ?? 0, cacheRead: u?.cache_read_input_tokens ?? 0, cacheWrite: u?.cache_creation_input_tokens ?? 0 },
          });
          addItem(ticket.id, { kind: "run", text: String(runMeta.run), meta: runMeta }, runId);
        }
        const delta = toDelta(msg);
        if (delta) events.emit("delta", { ticketId: ticket.id, ...delta });
        // A spec or plan run that succeeds ends in a document for review, not in "Completed."
        const docReady = msg.type === "result" && msg.subtype === "success" && phase !== "build";
        for (const item of toItems(msg)) {
          if (docReady && item.kind === "result") continue;
          if (item.kind === "tool_result") item.meta.decision = decisions.get(String(item.meta.toolUseId)) ?? "not asked (the SDK allows it)";
          addItem(ticket.id, item.kind === "result" || item.kind === "error" ? { ...item, meta: { ...item.meta, ...ran } } : item);
        }
        if (msg.type === "result") {
          gotResult = true;
          // total_cost_usd already includes earlier turns of a resumed session, so assign rather than add.
          // A side session's cost also counts as "earlier" for the next run in the build's session.
          const before = store.getTicket(ticket.id)!.priorCostUsd;
          store.updateTicket(ticket.id, { costUsd: priorCost + msg.total_cost_usd, ...(side && { priorCostUsd: before + msg.total_cost_usd }) });
          if (side) {
            if (docReady) reviewed(ticket.id, msg.structured_output, job.reviewRound, { costUsd: msg.total_cost_usd, turns: msg.num_turns, ...ran });
            else setStatus(ticket.id, "review_failed");
          } else if (docReady && phase === "spec") {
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
      if (builtOk) await verify(store.getTicket(ticket.id)!, job.fixRound, job.reviewRound, abort.signal);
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
      if (status === "done") deps.onDone?.(ticket.id); // after the audit commit, before the next job: see ship.ts
      pump();
    }
  }

  /**
   * Runs the agreed checks after a successful build run. Pass: on to the review. Fail: the agent gets the output
   * and another run to fix it, until maxFixRounds; then the ticket waits for you.
   */
  async function verify(ticket: Ticket, fixRound: number, reviewRound: number, signal: AbortSignal): Promise<void> {
    const command = ticket.checkCommand;
    if (!command) return startReview(ticket, reviewRound);
    setStatus(ticket.id, "checking");
    const r = await runCheck(command, ticket.worktree, ticket.repo, signal);
    if (signal.aborted) return void setStatus(ticket.id, "cancelled");
    const passed = r.exitCode === 0 && !r.timedOut;
    const meta = { command, passed, exitCode: r.exitCode, timedOut: r.timedOut, durationMs: r.durationMs, fixRound };
    addItem(ticket.id, { kind: "check", text: r.output.slice(-16_000), meta });
    if (passed) startReview(ticket, reviewRound);
    else if (fixRound >= maxFixRounds) setStatus(ticket.id, "checks_failed");
    else enqueue(ticket.id, fixPrompt(command, r), true, fixRound + 1, { reviewRound });
  }

  /** What a new session starts from: the approved spec (or the request when there was none) and the plan. */
  function handoff(ticketId: string): Handoff {
    const items = store.listItems(ticketId);
    const doc = (kind: string) => items.findLast((i) => i.kind === kind)?.text;
    return { spec: doc("spec"), request: store.getTicket(ticketId)!.prompt, plan: doc("plan") ?? "" };
  }

  /** The checks passed (or there are none): queue the reviewer on the change. Nothing changed: nothing to review. */
  function startReview(ticket: Ticket, reviewRound: number): void {
    if (!reviewer) return void setStatus(ticket.id, "done");
    let diff: string;
    try {
      diff = reviewer.diff(ticket);
    } catch (err) {
      addItem(ticket.id, { kind: "error", text: `Could not collect the change for review: ${err instanceof Error ? err.message : err}`, meta: {} });
      return void setStatus(ticket.id, "review_failed");
    }
    if (!diff.trim()) return void setStatus(ticket.id, "done");
    enqueue(ticket.id, reviewPrompt(handoff(ticket.id), diff, ticket.checkCommand ?? ""), false, 0, { phase: "review", reviewRound });
  }

  /** The reviewer's verdict. Blocking findings go back to the build's session, until maxRounds; then it waits for you. */
  function reviewed(ticketId: string, output: unknown, reviewRound: number, meta: Record<string, unknown>): void {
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
  }

  /** Parks the agent until the human answers via answer(); the abort signal (cancel) settles it too. */
  function ask(ticketId: string, tool: string, input: Record<string, unknown>, signal: AbortSignal, why = ""): Promise<PermissionResult> {
    const id = randomUUID();
    const text = why ? `${why}. ${describe(tool, input)}` : describe(tool, input);
    const request = addItem(ticketId, { kind: "request", text, meta: { tool, input, state: "pending", ...(why && { why }) } }, id);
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
      enqueue(ticketId, buildPrompt(feedback, checkCommand, handoff(ticketId)), false);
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
    if (status === "spec_review" || status === "plan_review" || status === "checks_failed" || status === "review_failed" || status === "ship_failed") {
      if (status === "spec_review" || status === "plan_review") setDocState(ticketId, status === "spec_review" ? "spec" : "plan", "cancelled");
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
        out.push({ kind: "tool", text: describe(block.name, block.input), meta: { tool: block.name, input: block.input, toolUseId: block.id } });
    }
    return out;
  }
  // What each tool returned (for the Debug tab), cut: a Read of a big file would fill the database.
  if (msg.type === "user" && Array.isArray(msg.message.content)) {
    return (msg.message.content as any[])
      .filter((b) => b.type === "tool_result")
      .map((b) => {
        const text = typeof b.content === "string" ? b.content : Array.isArray(b.content) ? b.content.map((c: any) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n") : "";
        return { kind: "tool_result" as const, text: text.length > 8000 ? `${text.slice(0, 8000)}\n[cut: ${text.length} characters in all]` : text, meta: { toolUseId: b.tool_use_id, isError: !!b.is_error } };
      });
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
