import type { Phase } from "./store.ts";

// Tickets, settings and the API name a tier, never a vendor's model: TIER_MODELS is the one place those appear.
export const TIERS = ["strong", "balanced", "fast"] as const;
export type Tier = (typeof TIERS)[number];
const TIER_MODELS: Record<Tier, string> = { strong: "opus", balanced: "sonnet", fast: "haiku" };
// How hard the model thinks before answering. Models without effort levels ignore it.
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export interface ModelChoice {
  tier: Tier;
  effort: Effort;
  /** The model the tier stood for when the ticket was created: a later change of mapping doesn't switch it mid-ticket. */
  model: string;
}
/** A ticket's phases, plus the review: not a phase of its own, it runs between builds. */
export type ModelPhase = Phase | "review";
export type PhaseModels = Record<ModelPhase, ModelChoice>;
export interface ModelSettings {
  tiers: Record<Tier, string>;
  defaults: Record<ModelPhase, { tier: Tier; effort: Effort }>;
}
const PHASES: ModelPhase[] = ["spec", "plan", "build", "review"];

// A strong model decides what and how; a cheaper one follows the plan.
const DEFAULTS: ModelSettings["defaults"] = {
  spec: { tier: "strong", effort: "high" },
  plan: { tier: "strong", effort: "high" },
  build: { tier: "balanced", effort: "medium" },
  review: { tier: "strong", effort: "high" },
};

function check(tier: unknown, effort: unknown, where: string): { tier: Tier; effort: Effort } {
  if (!TIERS.includes(tier as never)) throw new Error(`${where}: tier must be one of ${TIERS.join(", ")}`);
  if (!EFFORTS.includes(effort as never)) throw new Error(`${where}: effort must be one of ${EFFORTS.join(", ")}`);
  return { tier: tier as Tier, effort: effort as Effort };
}

/**
 * From the environment: MODEL_STRONG, MODEL_BALANCED, MODEL_FAST say which model each tier is (any name the
 * agent SDK accepts); TIER_SPEC, TIER_PLAN, TIER_BUILD, TIER_REVIEW are each phase's default "tier:effort" (e.g. "strong:high").
 */
export function modelSettings(env: Record<string, string | undefined>): ModelSettings {
  const tiers = { ...TIER_MODELS };
  for (const t of TIERS) tiers[t] = env[`MODEL_${t.toUpperCase()}`]?.trim() || tiers[t];
  const defaults = { ...DEFAULTS };
  for (const phase of PHASES) {
    const name = `TIER_${phase.toUpperCase()}`;
    if (!env[name]) continue;
    const [tier, effort = DEFAULTS[phase].effort] = env[name].split(":");
    defaults[phase] = check(tier, effort, name);
  }
  return { tiers, defaults };
}

/** A new ticket's choices: each phase from the request (`{tier, effort}`) or the default. Throws on bad input. */
export function ticketModels(requested: unknown, s: ModelSettings): PhaseModels {
  if (requested !== undefined && (typeof requested !== "object" || requested === null)) throw new Error("models must be an object");
  const r = (requested ?? {}) as Record<string, { tier?: unknown; effort?: unknown } | undefined>;
  const out = {} as PhaseModels;
  for (const phase of PHASES) {
    const d = s.defaults[phase];
    const { tier, effort } = r[phase] === undefined ? d : check(r[phase]?.tier ?? d.tier, r[phase]?.effort ?? d.effort, `models.${phase}`);
    out[phase] = { tier, effort, model: s.tiers[tier] };
  }
  return out;
}

/** A ticket from before tiers ran one model everywhere; its tier is a best guess from that model's name. */
export function legacyModels(model: string): PhaseModels {
  const tier = TIERS.find((t) => TIER_MODELS[t] === model) ?? "balanced";
  const one = { tier, effort: "high" as Effort, model };
  return { spec: one, plan: one, build: one, review: one };
}

/**
 * What runs now: the phase's choice, except the last fix round, which gets the plan's. A build model that
 * failed every round so far gets one try from the model that wrote the plan.
 */
export function modelFor(models: PhaseModels, phase: ModelPhase, fixRound: number, maxFixRounds: number): ModelChoice {
  return phase === "build" && fixRound > 0 && fixRound === maxFixRounds ? models.plan : models[phase];
}
