import type { Options, PermissionResult, SdkPluginConfig, SDKMessage, SDKResultSuccess } from "@anthropic-ai/claude-agent-sdk";
import type { Route } from "./http.ts";
import type { ModelSettings } from "./models.ts";
import type { StatusInfo } from "./statuses.ts";
import type { Item, Store, Ticket } from "./store.ts";

/**
 * A feature plugs into the core: its phases, statuses, permission rules, routes and reactions to what a run does.
 * The core never names a feature; a feature names only the core (another feature it reaches through core.feature()).
 * In Kotlin terms: an interface whose every member is optional, like a Ktor plugin's hooks.
 *
 * A feature is created in two steps: its options (settings, fakes in tests), then `(core) => Feature`,
 * because its hooks need the core and the core needs every feature's phases and statuses.
 */
export type FeatureFactory = (core: Core) => Feature | Promise<Feature>;

export interface Feature {
  name: string;
  /** Statuses it adds (the core has queued, running, needs_input, done, failed, interrupted, cancelled). */
  statuses?: Record<string, Partial<StatusInfo>>;
  /** Agent phases it adds (the core has build). */
  phases?: PhaseDef[];
  /** What runs after a build succeeds, in feature order (checks, then review); each passes on with next(). */
  afterBuild?: (ctx: StepContext) => void | Promise<void>;
  /** What it adds to each agent session, built just before the session starts (step 07: the repo's instructions and skills). */
  session?: (run: Run) => SessionAdds | undefined;
  /** A rule that makes a tool call ask you (with why). The first feature to answer wins; none: the core's rule. */
  decide?: (call: ToolCall) => Decision | undefined;
  /** How a new ticket starts: the first feature to answer wins; none: the request goes straight to the build. */
  begin?: (ticket: Ticket, request: { prompt: string; body: Record<string, unknown> }) => { phase: string; prompt: string } | undefined;
  /** Fields it adds to a ticket in the API (list, detail, events): its own columns. */
  fields?: (ticket: Ticket) => object;
  /** Fields it adds to one ticket's detail view only. */
  detail?: (ticket: Ticket) => object;
  routes?: Route[];
  /** Its tables: SQL statements, in order, never edited once shipped (tracked per feature). */
  migrations?: string[];
  /** Files of the audit trail it writes (name → Markdown, or null for none yet). */
  artifacts?: (ticket: Ticket, items: Item[]) => Record<string, string | null>;
  on?: Hooks;
  /** Background work once the server runs (ship: polling pull requests). */
  start?: () => void;
  /** What other features (and tests) may call. */
  api?: Record<string, (...args: any[]) => any>;
}

/** Additions to one agent session. Several features' additions are joined in feature order. */
export interface SessionAdds {
  /** Text for the system prompt (the session's is empty otherwise). */
  instructions?: string;
  /** Local plugins to load: the only way skills reach a session, since no settings are loaded. */
  plugins?: SdkPluginConfig[];
  /** The skills the session may use, as `plugin:name`. Unlisted ones (the CLI's own) stay hidden. */
  skills?: string[];
  /** The sandbox Bash runs in (the SDK's): commands it allows run without asking. The first feature's wins. */
  sandbox?: Options["sandbox"];
  /** Tools added to the phase's own (Skill). */
  tools?: string[];
}

/** What a new ticket's creation tells the features: its base branch, and the request as sent (a feature's own fields). */
export interface Created {
  baseBranch: string | null;
  body: Record<string, unknown>;
}

/** What happens, as it happens. Handlers run in feature order. */
export interface Hooks {
  /** A new ticket, before its first run. baseBranch: the branch its worktree started from (null: a detached HEAD). */
  created?: (ticket: Ticket, ctx: Created) => void;
  runStart?: (run: Run) => void;
  message?: (run: Run, msg: SDKMessage) => void;
  /** Before an item of the run is stored: a handler may add to its meta. */
  item?: (run: Run, item: NewItem) => void;
  /** How a tool call was allowed or denied (Debug). */
  decision?: (run: Run, toolUseId: string, how: string) => void;
  /** A moment worth recording: a status with `recorded`, or a step like "plan approved". */
  milestone?: (ticketId: string, name: string) => void;
  /** Every status change, as it's stored (not a server restart's interrupted). */
  status?: (ticket: Ticket, status: string) => void;
  /** The ticket came to rest (after its run, or a cancel), after its milestone. */
  settled?: (ticketId: string, status: string) => void;
  /** Cancel on a ticket that waits for you, before it becomes cancelled. */
  cancelling?: (ticketId: string, status: string) => void;
}

/** What the core lends features. */
export interface Core {
  store: Store;
  models: ModelSettings;
  /** Every status, the core's and the features'. */
  statuses: Record<string, StatusInfo>;
  addItem: (ticketId: string, item: NewItem, id?: string) => Item;
  setStatus: (ticketId: string, status: string) => void;
  /** A ticket as the API shows it: with every feature's fields. */
  view: (ticket: Ticket) => Ticket & Record<string, unknown>;
  enqueue: (ticketId: string, prompt: string, opts?: JobOptions) => void;
  milestone: (ticketId: string, name: string) => void;
  /** Run the after-build steps from the one after `from` (a step that passed later, like the review). */
  continueAfter: (from: string, ctx: Omit<StepContext, "next">) => Promise<void>;
  /** Every feature's files of the audit trail (Feature.artifacts), in feature order. */
  sections: () => NonNullable<Feature["artifacts"]>[];
  /** Another feature's api (undefined when it isn't installed). */
  feature: <T = Record<string, (...args: any[]) => any>>(name: string) => T | undefined;
}

export type NewItem = { kind: string; text: string; meta: Record<string, unknown> };

export interface JobOptions {
  resume?: boolean;
  /** Its own phase; otherwise the ticket's. */
  phase?: string;
  /** How the Debug tab names the run; otherwise the phase. */
  label?: string;
  /** Run with another phase's model (the last fix round gets the plan's). */
  modelOf?: string;
  /** A run fixing what a check or a review found: changing a test asks you. */
  fix?: boolean;
  /** Features' own counts carried from run to run (fix rounds, review rounds). Reset when you start a run. */
  counters?: Record<string, number>;
}

export interface Job extends JobOptions {
  ticketId: string;
  prompt: string;
  counters: Record<string, number>;
}

export interface PhaseDef {
  name: string;
  /** Where it comes in a ticket's flow (spec 10, plan 20, build 30, review 40): the order of the model pickers. */
  order: number;
  tools: string[];
  /** Its default tier and effort (TIER_<NAME> overrides them). */
  model: { tier: string; effort: string };
  /** For tickets from before the phase existed: use this phase's model. */
  modelFallback?: string;
  /** Ends in structured output (a document, findings). */
  schema?: Record<string, unknown>;
  /** A session of its own on the side: the ticket's session (which fix runs resume) stays the build's. */
  ownSession?: boolean;
  /** Its status while it runs (default running) and when it fails (default failed). */
  running?: string;
  failed?: string;
  /** A success ends in this instead of "Completed." and done (gates, review). */
  onSuccess?: (run: Run, msg: SDKResultSuccess) => void | Promise<void>;
}

/** One agent run, as hooks and phases see it. */
export interface Run {
  ticket: Ticket;
  job: Job;
  phase: PhaseDef;
  /** A new session, not a resumed one. */
  fresh: boolean;
  model: { tier: string; effort: string; model: string };
  /** What the session had cost before this run (total_cost_usd counts the whole session). */
  sessionCostBefore: number;
  signal: AbortSignal;
}

export interface StepContext {
  ticket: Ticket;
  job: Job;
  signal: AbortSignal;
  /** Pass on to the next step; after the last one the ticket is done. */
  next: () => Promise<void>;
}

export interface ToolCall {
  tool: string;
  input: Record<string, unknown>;
  ticket: Ticket;
  job: Job;
}

/**
 * Ask you, with why (shown on the request; "" for none). `how` names it in the Debug tab. A feature can't allow:
 * allowing before the core's rule would skip it (.git, paths outside the worktree).
 */
export type Decision = { ask: string; how: string };

export type { PermissionResult };
