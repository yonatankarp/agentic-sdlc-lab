import { EventEmitter } from "node:events";
import type { FeatureFactory } from "../src/core/feature.ts";
import { ticketModels } from "../src/core/models.ts";
import { createLab, type QueryFn } from "../src/core/runner.ts";
import { openStore, type Store, type Ticket } from "../src/core/store.ts";
import { artifacts } from "../src/features/artifacts/index.ts";
import { checks } from "../src/features/checks/index.ts";
import type { RunCheck } from "../src/features/checks/sandbox.ts";
import { debug } from "../src/features/debug/index.ts";
import { gates } from "../src/features/gates/index.ts";
import { review, type ReviewSettings } from "../src/features/review/index.ts";

/** What the tests build a lab from: the features the server has, with fakes where they'd reach outside. */
export interface TestLab {
  store: Store;
  events?: EventEmitter;
  query?: QueryFn;
  runCheck?: RunCheck;
  maxFixRounds?: number;
  /** The reviewer; none: a passing build is done (as without the feature). */
  review?: ReviewSettings;
  /** Stands in for writing and committing the audit trail. */
  record?: (store: Store, ticketId: string, milestone: string) => void;
  /** Features after these (ship, debug, a test's own). */
  more?: FeatureFactory[];
}

const noQuery: QueryFn = () => (async function* () {})();

export function makeLab(t: TestLab) {
  const lab = createLab({
    store: t.store,
    events: t.events ?? new EventEmitter(),
    query: t.query ?? noQuery,
    maxTurns: 5,
    maxBudgetUsd: 0.1,
    features: [
      gates(),
      checks({ runCheck: t.runCheck ?? (async () => ({ exitCode: 0, output: "", timedOut: false, durationMs: 1 })), maxFixRounds: t.maxFixRounds ?? 3 }),
      ...(t.review ? [review(t.review)] : []),
      artifacts({ record: t.record ?? (() => false) }),
      ...(t.more ?? []),
      debug(),
    ],
  });
  const g = lab.feature<{ reviewSpec: (id: string, approve: boolean, feedback: string) => boolean; reviewPlan: (id: string, approve: boolean, feedback: string, edited?: string) => boolean }>("gates")!;
  return Object.assign(lab, { reviewSpec: g.reviewSpec, reviewPlan: g.reviewPlan });
}

/** Every phase's default: spec, plan and review strong (opus), build balanced (sonnet). */
export const MODELS = ticketModels(undefined, makeLab({ store: openStore(":memory:"), review: { maxRounds: 1, diff: () => "" } }).core.models);

/** A ticket as the tests write it: the core's fields, plus the features' columns (checks', ship's). */
export type TestTicket = Ticket & { checkCommand?: string | null; baseBranch?: string | null; prUrl?: string | null };

export function createTicket(store: Store, { checkCommand = null, baseBranch = null, prUrl = null, ...t }: TestTicket): void {
  store.createTicket(t);
  store.db.prepare("UPDATE tickets SET check_command = ?, base_branch = ?, pr_url = ? WHERE id = ?").run(checkCommand, baseBranch, prUrl, t.id);
}
