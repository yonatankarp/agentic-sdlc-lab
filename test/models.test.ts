import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultModels, modelFor, ticketModels } from "../src/models.ts";

test("defaults: built in, or MODEL_<PHASE>=model[:effort]; a typo is an error, not a silent fallback", () => {
  assert.deepEqual(defaultModels({}).build, { model: "sonnet", effort: "medium" });
  const d = defaultModels({ MODEL_BUILD: "haiku:low", MODEL_SPEC: "sonnet" });
  assert.deepEqual(d.build, { model: "haiku", effort: "low" });
  assert.deepEqual(d.spec, { model: "sonnet", effort: "high" }, "no effort given: the phase's built-in effort");
  assert.deepEqual(d.plan, { model: "opus", effort: "high" });
  assert.throws(() => defaultModels({ MODEL_PLAN: "opsu" }), /MODEL_PLAN: model must be one of/);
  assert.throws(() => defaultModels({ MODEL_PLAN: "opus:hgih" }), /MODEL_PLAN: effort must be one of/);
});

test("a ticket overrides what it names and keeps the defaults for the rest", () => {
  const d = defaultModels({});
  assert.equal(ticketModels(undefined, d), d);
  const t = ticketModels({ build: { model: "opus" } }, d);
  assert.deepEqual(t.build, { model: "opus", effort: "medium" });
  assert.deepEqual(t.plan, d.plan);
  assert.throws(() => ticketModels({ build: { model: "gpt" } }, d), /models\.build: model/);
  assert.throws(() => ticketModels({ spec: { effort: 9 } }, d), /models\.spec: effort/);
  assert.throws(() => ticketModels("opus", d), /models must be an object/);
});

test("the last fix round of a build runs on the plan's model; nothing else escalates", () => {
  const m = defaultModels({});
  assert.equal(modelFor(m, "build", 0, 3).model, "sonnet");
  assert.equal(modelFor(m, "build", 2, 3).model, "sonnet");
  assert.equal(modelFor(m, "build", 3, 3).model, "opus");
  assert.equal(modelFor(m, "build", 0, 0).model, "sonnet", "no fix rounds: the build itself never escalates");
  assert.equal(modelFor(m, "spec", 0, 3).model, "opus");
});
