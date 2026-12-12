import { randomUUID } from "node:crypto";
import type { EventEmitter } from "node:events";
import type { Options, PermissionResult, SDKMessage, SDKResultSuccess } from "@anthropic-ai/claude-agent-sdk";
import type { Core, Created, Feature, FeatureFactory, Hooks, Job, JobOptions, NewItem, PhaseDef, Run, StepContext } from "./feature.ts";
import type { Route } from "./http.ts";
import { type ModelChoice, modelSettings } from "./models.ts";
import { decide, TOOLS } from "./permissions.ts";
import { describe, toDelta, toItems } from "./sdk.ts";
import { CORE_STATUSES, type StatusInfo } from "./statuses.ts";
import type { Item, Store, Ticket } from "./store.ts";

/** Same shape as the SDK's query(); tests pass a fake. */
export type QueryFn = (args: { prompt: string; options: Options }) => AsyncIterable<SDKMessage>;

export interface Answer {
  allow: boolean;
  answers?: Record<string, string>;
  message?: string;
}

export interface LabDeps {
  store: Store;
  events: EventEmitter;
  query: QueryFn;
  maxTurns: number;
  maxBudgetUsd: number;
  /** How many runs may work at once (MAX_PARALLEL). Default 1. A run waiting for your answer doesn't count. */
  maxParallel?: number;
  /** TIER_<PHASE>, MODEL_<TIER>: see models.ts. */
  env?: Record<string, string | undefined>;
  features?: FeatureFactory[];
}

interface Pending {
  ticketId: string;
  tool: string;
  input: Record<string, unknown>;
  settle: (result: PermissionResult, state: string, extra?: Record<string, unknown>) => void;
}

/** The core's own phase: do the work. It may change code; it ends in the after-build steps, then done. */
const BUILD: PhaseDef = { name: "build", order: 30, tools: TOOLS, model: { tier: "balanced", effort: "medium" } };

export type Lab = ReturnType<typeof createLab>;

/**
 * The core: runs up to maxParallel tickets at once, each in its own worktree; the rest wait in a queue. It owns
 * the SDK session, cost, items, statuses, your answers to permission requests, and cancel. Everything else (which
 * phases exist, what happens after a run, what you approve) comes from the features, which it never names.
 * Emits "ticket" (the ticket as the API shows it), "item" (Item) and "delta" ({ticketId, kind, text}) on `events`.
 */
export function createLab(deps: LabDeps) {
  const { store, events, query, maxTurns, maxBudgetUsd, maxParallel = 1 } = deps;
  const queue: Job[] = [];
  const pending = new Map<string, Pending>();
  const active = new Map<string, { abort: AbortController; running: string }>();

  const statuses: Record<string, StatusInfo> = { ...CORE_STATUSES };
  const phases = new Map<string, PhaseDef>([["build", BUILD]]);
  const features: Feature[] = [];
  // One feature's failing handler must not stop the others, the queue, or the server.
  const hook = <K extends keyof Hooks>(name: K, ...args: Parameters<NonNullable<Hooks[K]>>) => {
    for (const f of features) {
      try {
        (f.on?.[name] as ((...a: unknown[]) => void) | undefined)?.(...args);
      } catch (err) {
        console.error(`Feature ${f.name}, ${name}: ${err instanceof Error ? err.stack : err}`);
      }
    }
  };

  const view = (t: Ticket) => Object.assign({ ...t }, ...features.map((f) => f.fields?.(t) ?? {}));
  function setStatus(id: string, status: string): void {
    if (!statuses[status]) throw new Error(`No feature registers the status "${status}"`);
    const ticket = store.updateTicket(id, { status });
    events.emit("ticket", view(ticket));
    hook("status", ticket, status);
  }

  function addItem(ticketId: string, { kind, text, meta }: NewItem, id: string = randomUUID()): Item {
    const item = { id, ticketId, kind, text, meta, ts: Date.now() };
    store.saveItem(item);
    events.emit("item", item);
    return item;
  }

  function enqueue(ticketId: string, prompt: string, opts: JobOptions = {}): void {
    queue.push({ ...opts, ticketId, prompt, counters: opts.counters ?? {} });
    setStatus(ticketId, "queued");
    pump();
  }

  // A run waiting for your answer doesn't hold a slot: it costs nothing until you answer.
  // shortcut: when it resumes, more than maxParallel may work for a while; pause the queue instead if that matters.
  const working = () => [...active.keys()].filter((id) => ![...pending.values()].some((p) => p.ticketId === id)).length;
  function pump(): void {
    while (queue.length && working() < maxParallel) {
      // One run per ticket: a follow-up queued while its ticket still runs waits for it.
      const i = queue.findIndex((j) => !active.has(j.ticketId));
      if (i < 0) return;
      void run(queue.splice(i, 1)[0]);
    }
  }

  const milestone = (ticketId: string, name: string) => hook("milestone", ticketId, name);

  /** The after-build steps, from index `i`: each passes on with next(); after the last, the ticket is done. */
  function stepsFrom(i: number, ctx: Omit<StepContext, "next">): Promise<void> {
    const steps = features.filter((f) => f.afterBuild);
    if (i >= steps.length) return Promise.resolve(setStatus(ctx.ticket.id, "done"));
    return Promise.resolve(steps[i].afterBuild!({ ...ctx, next: () => stepsFrom(i + 1, ctx) }));
  }

  const core: Core = {
    store,
    models: { tiers: { strong: "", balanced: "", fast: "" }, defaults: {} }, // set once every phase is known
    statuses,
    addItem,
    setStatus,
    view,
    enqueue,
    milestone,
    continueAfter: (from, ctx) => stepsFrom(features.filter((f) => f.afterBuild).findIndex((f) => f.name === from) + 1, ctx),
    sections: () => features.flatMap((f) => (f.artifacts ? [f.artifacts] : [])),
    feature: (name) => features.find((f) => f.name === name)?.api as never,
  };

  // Install the features: each sees the core; the core collects what they bring, in their order.
  for (const make of deps.features ?? []) {
    const f = make(core) as Feature;
    features.push(f);
    // A new status, or more about one that exists (ship: done is where shipping starts).
    for (const [name, info] of Object.entries(f.statuses ?? {})) statuses[name] = { ...statuses[name], ...info } as StatusInfo;
    for (const p of f.phases ?? []) phases.set(p.name, p);
    if (f.migrations) store.migrateFeature(f.name, f.migrations);
  }
  const ordered = [...phases.values()].sort((a, b) => a.order - b.order);
  store.knowPhases(ordered);
  core.models = modelSettings(deps.env ?? {}, ordered);

  /** The ticket's choice for the phase; a ticket from before the phase existed gets today's default. */
  function modelOf(ticket: Ticket, phase: string): ModelChoice {
    const chosen = ticket.models[phase];
    if (chosen) return chosen;
    const d = core.models.defaults[phase] ?? core.models.defaults.build;
    return { ...d, model: core.models.tiers[d.tier] };
  }

  async function run(job: Job): Promise<void> {
    const ticket = store.getTicket(job.ticketId)!;
    const abort = new AbortController();
    const slot = { abort, running: "running" };
    active.set(ticket.id, slot);
    let gotResult = false;
    let success: SDKResultSuccess | null = null;
    let failure: string | null = null;

    try {
      // A phase no installed feature runs fails the run: running it as a build would hand a read-only phase write tools.
      const phase = phases.get(job.phase ?? ticket.phase);
      if (!phase) throw new Error(`No installed feature runs the "${job.phase ?? ticket.phase}" phase`);
      const side = !!phase.ownSession;
      slot.running = phase.running ?? "running";
      setStatus(ticket.id, slot.running);
      let sessionId = ticket.sessionId;
      const fresh = side || !(job.resume && ticket.sessionId);
      // The SDK reports cost per session. A new session starts from what the ticket has spent so far.
      const priorCost = fresh ? ticket.costUsd : ticket.priorCostUsd;
      if (fresh && !side) store.updateTicket(ticket.id, { priorCostUsd: priorCost });
      const model = (job.modelOf && ticket.models[job.modelOf]) || modelOf(ticket, phase.name);
      const ran = { tier: model.tier, effort: model.effort, model: model.model }; // on every result and document card: what did this
      const sessionCostBefore = fresh ? 0 : ticket.costUsd - ticket.priorCostUsd; // total_cost_usd counts the whole session
      const r: Run = { ticket, job, phase, fresh, model: ran, sessionCostBefore, signal: abort.signal };
      hook("runStart", r);
      const decided = (id: string, how: string) => (res: PermissionResult) => (hook("decision", r, id, res.behavior === "allow" ? how : `${how}: denied`), res);

      // What features add to this session: none (the usual case without CLAUDE.md or skills) leaves the options as they were.
      const adds = features.flatMap((f) => { try { return f.session?.(r) ?? []; } catch (err) { console.error(`Feature ${f.name}: session:`, err); return []; } });
      const instructions = adds.map((a) => a.instructions).filter(Boolean).join("\n\n");
      const skills = adds.flatMap((a) => a.skills ?? []);
      const messages = query({
        prompt: job.prompt,
        options: {
          cwd: ticket.worktree,
          model: model.model,
          effort: model.effort,
          resume: fresh ? undefined : ticket.sessionId!,
          tools: [...new Set([...phase.tools, ...adds.flatMap((a) => a.tools ?? [])])],
          ...(instructions && { systemPrompt: instructions }),
          ...(skills.length && { skills, plugins: adds.flatMap((a) => a.plugins ?? []) }),
          // Bash in a sandbox: what it may do runs without asking; a command that leaves it still asks you.
          ...(adds.find((a) => a.sandbox) && { sandbox: adds.find((a) => a.sandbox)!.sandbox }),
          permissionMode: "default",
          // No user/project settings: their allow-rules would be checked before canUseTool and skip our gate.
          settingSources: [],
          // Only the MCP servers we pass (none). Without this the session also gets the account's claude.ai
          // connectors (mail, drive...): more tools to approve by mistake, and ~60k extra tokens of context.
          strictMcpConfig: true,
          mcpServers: {},
          // A phase that ends in a document or findings: structured output.
          outputFormat: phase.schema && { type: "json_schema", schema: phase.schema },
          // The features' rules first: they can only make a call ask you (a fix changing a test), never skip the
          // core's rule. Then the core's rule, then you.
          canUseTool: (tool, input, { signal, toolUseID }) => {
            for (const f of features) {
              const d = f.decide?.({ tool, input, ticket, job });
              if (d) return ask(ticket.id, tool, input, signal, d.ask).then(decided(toolUseID, d.how));
            }
            return decide(tool, input, ticket.worktree) === "allow"
              ? Promise.resolve({ behavior: "allow" as const }).then(decided(toolUseID, "allowed by rule"))
              : ask(ticket.id, tool, input, signal).then(decided(toolUseID, "asked you"));
          },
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
        hook("message", r, msg);
        const delta = toDelta(msg);
        if (delta) events.emit("delta", { ticketId: ticket.id, ...delta });
        // A phase that ends in its own outcome (a document, findings) doesn't also say "Completed."
        const ownEnd = msg.type === "result" && msg.subtype === "success" && !!phase.onSuccess;
        for (const item of toItems(msg)) {
          if (ownEnd && item.kind === "result") continue;
          hook("item", r, item);
          addItem(ticket.id, item.kind === "result" || item.kind === "error" ? { ...item, meta: { ...item.meta, ...ran } } : item);
        }
        if (msg.type === "result") {
          gotResult = true;
          // total_cost_usd already includes earlier turns of a resumed session, so assign rather than add.
          // A side session's cost also counts as "earlier" for the next run in the build's session.
          const before = store.getTicket(ticket.id)!.priorCostUsd;
          store.updateTicket(ticket.id, { costUsd: priorCost + msg.total_cost_usd, ...(side && { priorCostUsd: before + msg.total_cost_usd }) });
          if (msg.subtype === "success") success = msg;
          else setStatus(ticket.id, phase.failed ?? "failed");
        }
      }
      if (!gotResult) failure = "Agent stopped without a result.";
      // Inside the run's slot: Cancel still reaches what a phase or a step does next (checks run here).
      if (success && phase.onSuccess) await phase.onSuccess(r, success);
      else if (success) await stepsFrom(0, { ticket: store.getTicket(ticket.id)!, job, signal: abort.signal });
    } catch (err) {
      // After an error result the SDK also throws; the result item already says what went wrong.
      if (!gotResult) failure = err instanceof Error ? err.message : String(err);
    } finally {
      active.delete(ticket.id);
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
      if (statuses[status].recorded) milestone(ticket.id, status.replace("_", " "));
      hook("settled", ticket.id, status); // after the milestone (the audit commit), before the next job
      pump();
    }
  }

  /** Parks the agent until the human answers via answer(); the abort signal (cancel) settles it too. */
  function ask(ticketId: string, tool: string, input: Record<string, unknown>, signal: AbortSignal, why = ""): Promise<PermissionResult> {
    const id = randomUUID();
    const text = why ? `${why}. ${describe(tool, input)}` : describe(tool, input);
    const request = addItem(ticketId, { kind: "request", text, meta: { tool, input, state: "pending", ...(why && { why }) } }, id);
    setStatus(ticketId, "needs_input");
    queueMicrotask(pump); // its slot is free while it waits (after pending has it)

    return new Promise((resolve) => {
      const onAbort = () => settle({ behavior: "deny", message: "The run was cancelled." }, "expired");
      function settle(result: PermissionResult, state: string, extra: Record<string, unknown> = {}) {
        if (!pending.delete(id)) return;
        signal.removeEventListener("abort", onAbort);
        addItem(ticketId, { kind: "request", text: request.text, meta: { ...request.meta, ...extra, state } }, id);
        const stillWaiting = [...pending.values()].some((p) => p.ticketId === ticketId);
        const slot = active.get(ticketId);
        if (slot && !signal.aborted && !stillWaiting) setStatus(ticketId, slot.running);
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

  function cancel(ticketId: string): boolean {
    const status = store.getTicket(ticketId)?.status;
    // Resting states: nothing runs, so there's nothing to abort.
    if (status && statuses[status]?.resting) {
      hook("cancelling", ticketId, status);
      setStatus(ticketId, "cancelled");
      milestone(ticketId, "cancelled");
      hook("settled", ticketId, "cancelled");
      return true;
    }
    if (active.has(ticketId)) {
      active.get(ticketId)!.abort.abort();
      return true;
    }
    const i = queue.findIndex((j) => j.ticketId === ticketId);
    if (i < 0) return false;
    queue.splice(i, 1);
    setStatus(ticketId, "cancelled");
    milestone(ticketId, "cancelled");
    hook("settled", ticketId, "cancelled");
    return true;
  }

  /** How a new ticket starts: a feature's first phase (the spec, the plan), or straight to the build. */
  const begin = (ticket: Ticket, request: { prompt: string; body: Record<string, unknown> }) =>
    features.reduce<{ phase: string; prompt: string } | undefined>((got, f) => got ?? f.begin?.(ticket, request), undefined) ?? { phase: "build", prompt: request.prompt };

  return {
    core,
    enqueue,
    answer,
    cancel,
    addItem,
    view,
    begin,
    created: (ticket: Ticket, ctx: Created) => hook("created", ticket, ctx),
    routes: (): Route[] => features.flatMap((f) => f.routes ?? []),
    detail: (ticket: Ticket) => Object.assign({}, ...features.map((f) => f.detail?.(ticket) ?? {})),
    statuses,
    /** Background work (ship's PR polling), once the server listens. */
    start: () => features.forEach((f) => f.start?.()),
    feature: core.feature,
  };
}
