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
/** A choice per phase the lab runs (the core's build, and the features' phases). */
export type PhaseModels = Record<string, ModelChoice>;
export interface ModelSettings {
  tiers: Record<Tier, string>;
  defaults: Record<string, { tier: Tier; effort: Effort }>;
}

function check(tier: unknown, effort: unknown, where: string): { tier: Tier; effort: Effort } {
  if (!TIERS.includes(tier as never)) throw new Error(`${where}: tier must be one of ${TIERS.join(", ")}`);
  if (!EFFORTS.includes(effort as never)) throw new Error(`${where}: effort must be one of ${EFFORTS.join(", ")}`);
  return { tier: tier as Tier, effort: effort as Effort };
}

/**
 * From the environment: MODEL_STRONG, MODEL_BALANCED, MODEL_FAST say which model each tier is (any name the
 * agent SDK accepts); TIER_<PHASE> (TIER_SPEC, TIER_BUILD…) is a phase's default "tier:effort" (e.g. "strong:high").
 * `phases`: each phase's own default (PhaseDef.model).
 */
export function modelSettings(env: Record<string, string | undefined>, phases: { name: string; model: { tier: string; effort: string } }[]): ModelSettings {
  const tiers = { ...TIER_MODELS };
  for (const t of TIERS) tiers[t] = env[`MODEL_${t.toUpperCase()}`]?.trim() || tiers[t];
  const defaults: ModelSettings["defaults"] = {};
  for (const p of phases) {
    const name = `TIER_${p.name.toUpperCase()}`;
    const [tier, effort = p.model.effort] = env[name] ? env[name].split(":") : [p.model.tier, p.model.effort];
    defaults[p.name] = check(tier, effort, env[name] ? name : `phase ${p.name}`);
  }
  return { tiers, defaults };
}

/** A new ticket's choices: each phase from the request (`{tier, effort}`) or the default. Throws on bad input. */
export function ticketModels(requested: unknown, s: ModelSettings): PhaseModels {
  if (requested !== undefined && (typeof requested !== "object" || requested === null)) throw new Error("models must be an object");
  const r = (requested ?? {}) as Record<string, { tier?: unknown; effort?: unknown } | undefined>;
  const out: PhaseModels = {};
  for (const [phase, d] of Object.entries(s.defaults)) {
    const { tier, effort } = r[phase] === undefined ? d : check(r[phase]?.tier ?? d.tier, r[phase]?.effort ?? d.effort, `models.${phase}`);
    out[phase] = { tier, effort, model: s.tiers[tier] };
  }
  return out;
}

/** A ticket from before tiers ran one model everywhere; its tier is a best guess from that model's name. */
export function legacyChoice(model: string): ModelChoice {
  return { tier: TIERS.find((t) => TIER_MODELS[t] === model) ?? "balanced", effort: "high", model };
}
