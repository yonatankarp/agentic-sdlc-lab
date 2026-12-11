import { test } from "node:test";
import assert from "node:assert/strict";
import { legacyChoice, modelSettings as settingsFor, ticketModels } from "../../src/core/models.ts";

// The phases and defaults the lab's features bring (gates: spec and plan; the core: build).
const PHASES = [
  { name: "spec", model: { tier: "strong", effort: "high" } },
  { name: "plan", model: { tier: "strong", effort: "high" } },
  { name: "build", model: { tier: "balanced", effort: "medium" } },
];
const modelSettings = (env: Record<string, string>) => settingsFor(env, PHASES);

test("settings: built-in defaults, TIER_<PHASE>=tier[:effort], MODEL_<TIER>=any model name; a typo is an error", () => {
  const s = modelSettings({});
  assert.deepEqual(s.defaults.build, { tier: "balanced", effort: "medium" });
  assert.deepEqual(s.tiers, { strong: "opus", balanced: "sonnet", fast: "haiku" });
  const c = modelSettings({ TIER_BUILD: "fast:low", TIER_SPEC: "balanced", MODEL_STRONG: "claude-opus-5-5" });
  assert.deepEqual(c.defaults.build, { tier: "fast", effort: "low" });
  assert.deepEqual(c.defaults.spec, { tier: "balanced", effort: "high" }, "no effort given: the phase's built-in effort");
  assert.equal(c.tiers.strong, "claude-opus-5-5");
  assert.throws(() => modelSettings({ TIER_PLAN: "opus" }), /TIER_PLAN: tier must be one of strong, balanced, fast/);
  assert.throws(() => modelSettings({ TIER_PLAN: "strong:hgih" }), /TIER_PLAN: effort must be one of/);
});

test("a ticket names tiers; the model each stands for is fixed when the ticket is created", () => {
  const s = modelSettings({ MODEL_BALANCED: "sonnet-next" });
  const d = ticketModels(undefined, s);
  assert.deepEqual(d.build, { tier: "balanced", effort: "medium", model: "sonnet-next" });
  const t = ticketModels({ build: { tier: "strong" } }, s);
  assert.deepEqual(t.build, { tier: "strong", effort: "medium", model: "opus" });
  assert.deepEqual(t.plan, d.plan);
  assert.throws(() => ticketModels({ build: { tier: "opus" } }, s), /models\.build: tier/);
  assert.throws(() => ticketModels({ spec: { effort: 9 } }, s), /models\.spec: effort/);
  assert.throws(() => ticketModels("strong", s), /models must be an object/);
});

test("older tickets: their one model everywhere, tier guessed from its name", () => {
  assert.deepEqual(legacyChoice("haiku"), { tier: "fast", effort: "high", model: "haiku" });
  assert.equal(legacyChoice("some-other-model").tier, "balanced");
});
