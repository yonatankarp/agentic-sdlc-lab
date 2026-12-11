import type { Phase } from "./store.ts";

export const MODELS = ["haiku", "sonnet", "opus"] as const;
// How hard the model thinks before answering. Models without effort levels ignore it.
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export interface ModelChoice {
  model: string;
  effort: Effort;
}
export type PhaseModels = Record<Phase, ModelChoice>;
const PHASES: Phase[] = ["spec", "plan", "build"];

// A strong model decides what and how; a cheaper one follows the plan.
const BUILT_IN: PhaseModels = {
  spec: { model: "opus", effort: "high" },
  plan: { model: "opus", effort: "high" },
  build: { model: "sonnet", effort: "medium" },
};

function choice(model: unknown, effort: unknown, where: string): ModelChoice {
  if (!MODELS.includes(model as never)) throw new Error(`${where}: model must be one of ${MODELS.join(", ")}`);
  if (!EFFORTS.includes(effort as never)) throw new Error(`${where}: effort must be one of ${EFFORTS.join(", ")}`);
  return { model: model as string, effort: effort as Effort };
}

/** The server's defaults: MODEL_SPEC, MODEL_PLAN, MODEL_BUILD as "model:effort" (e.g. "opus:high"). */
export function defaultModels(env: Record<string, string | undefined>): PhaseModels {
  const out = { ...BUILT_IN };
  for (const phase of PHASES) {
    const name = `MODEL_${phase.toUpperCase()}`;
    const value = env[name];
    if (!value) continue;
    const [model, effort = BUILT_IN[phase].effort] = value.split(":");
    out[phase] = choice(model, effort, name);
  }
  return out;
}

/** A new ticket's choices: each phase from the request (`{model, effort}`) or the default. Throws on bad input. */
export function ticketModels(requested: unknown, defaults: PhaseModels): PhaseModels {
  if (requested === undefined) return defaults;
  if (typeof requested !== "object" || requested === null) throw new Error("models must be an object");
  const r = requested as Record<string, { model?: unknown; effort?: unknown } | undefined>;
  const out = { ...defaults };
  for (const phase of PHASES) {
    const given = r[phase];
    if (given === undefined) continue;
    out[phase] = choice(given?.model ?? defaults[phase].model, given?.effort ?? defaults[phase].effort, `models.${phase}`);
  }
  return out;
}

/**
 * What runs now: the phase's choice, except the last fix round, which gets the plan's. A build model that
 * failed every round so far gets one try from the model that wrote the plan.
 */
export function modelFor(models: PhaseModels, phase: Phase, fixRound: number, maxFixRounds: number): ModelChoice {
  return phase === "build" && fixRound > 0 && fixRound === maxFixRounds ? models.plan : models[phase];
}
