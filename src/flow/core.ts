import type { Handoff } from "../phases.ts";
import type { Item, ItemKind, Status, Store } from "../store.ts";

/**
 * What the runner (agent.ts) lends the parts of the process around a run: the checks loop, the review loop, the
 * spec and plan gates and the debug recorder. They decide what happens next; the runner runs it.
 */
export interface Core {
  store: Store;
  addItem: (ticketId: string, item: NewItem, id?: string) => Item;
  setStatus: (ticketId: string, status: Status) => void;
  record: (ticketId: string, milestone: string) => void;
  enqueue: (ticketId: string, prompt: string, resume: boolean, fixRound?: number, more?: Partial<Pick<Job, "reviewRound" | "fix" | "phase">>) => void;
}

export type NewItem = { kind: ItemKind; text: string; meta: Record<string, unknown> };

export interface Job {
  ticketId: string;
  prompt: string;
  resume: boolean;
  fixRound: number; // 0 for runs you started; n for the agent's nth attempt to fix failing checks
  reviewRound: number; // reviews that sent the work back so far, since you last started it
  fix: boolean; // a run fixing failing checks or review findings: changing a test asks you
  phase?: "review"; // the reviewer's run; otherwise the ticket's phase
}

/** What a new session starts from: the approved spec (or the request when there was none) and the plan. */
export function handoff(store: Store, ticketId: string): Handoff {
  const items = store.listItems(ticketId);
  const doc = (kind: string) => items.findLast((i) => i.kind === kind)?.text;
  return { spec: doc("spec"), request: store.getTicket(ticketId)!.prompt, plan: doc("plan") ?? "" };
}
