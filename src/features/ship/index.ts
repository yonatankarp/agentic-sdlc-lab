import fs from "node:fs";
import type { FeatureFactory } from "../../core/feature.ts";
import { found, HttpError, or } from "../../core/http.ts";
import { status } from "../../core/statuses.ts";
import type { Ticket } from "../../core/store.ts";
import { type Gh, githubOrigin } from "../../core/git.ts";
import { createShipper, shipFields } from "./ship.ts";

export interface ShipSettings {
  gh: Gh;
  /** The ticket's change without the audit trail: what ships, and the diff view. */
  diff: (t: Ticket) => string;
  /** How often to look for merged or closed PRs (minutes). 0: never (tests). */
  pollMin: number;
}

/**
 * Step 05: a finished ticket leaves the lab, as a PR (opened on its own) or a local merge (your button). Owns the
 * ticket's base branch and PR (fields), the ship statuses, the diff view, and the PR polling.
 * done → shipping → pr_open → merged | pr_closed (GitHub), or done → merged (a local merge).
 */
export const shipping = ({ gh, diff, pollMin }: ShipSettings): FeatureFactory => (core) => {
  const shipper = createShipper({ core, gh, diff });
  const ticketOf = (id: string) => found(core.store.getTicket(id), "No such ticket");
  return {
    name: "ship",
    statuses: {
      done: { step: "ship", shippable: true },
      shipping: status("Running", "Shipping", "active", { step: "ship", afterRestart: "ship_failed" }), // the work is done: Retry ships it, no agent run needed
      ship_failed: status("Needs you", "Ship failed", "danger", { step: "ship", cancellable: true, resting: true, followUp: true, shippable: true }),
      pr_open: status("Done", "PR open", "success", { step: "ship", followUp: true }), // a follow-up's commits go to the same PR
      merged: status("Done", "Merged", "merged", { step: "finished" }), // merged and pr_closed: the worktree is gone
      pr_closed: status("Stopped", "PR closed", "neutral", { step: "ship" }),
    },
    fields: (t) => shipFields(core, t.id),
    detail: (t) => ({ github: !!githubOrigin(t.repo) }),
    on: {
      created: (t, { baseBranch }) => shipper.started(t.id, baseBranch),
      // After the audit commit, before the next job: shipping is set before anything else can start on the ticket.
      settled: (id, s) => s === "done" && shipper.afterDone(id),
    },
    routes: [
      {
        method: "GET",
        path: /^\/api\/tickets\/([\w-]+)\/diff$/,
        handle: ({ params: [id] }) => {
          const ticket = ticketOf(id);
          const { prUrl } = shipFields(core, id);
          if (!fs.existsSync(ticket.worktree)) throw new HttpError(410, prUrl ? `The worktree is removed: see ${prUrl}` : "The worktree is removed");
          return { diff: diff(ticket) };
        },
      },
      {
        method: "POST",
        path: /^\/api\/tickets\/([\w-]+)\/ship$/,
        handle: async ({ params: [id] }) => {
          const ticket = ticketOf(id);
          await or(409, () => shipper.ship(ticket.id));
          return core.view(core.store.getTicket(ticket.id)!);
        },
      },
    ],
    start() {
      if (!pollMin) return;
      // Merged or closed PRs free their worktrees: now, then every few minutes.
      const poll = () => shipper.poll().catch((e) => console.error(`Checking pull requests: ${e.message}`));
      void poll();
      setInterval(poll, pollMin * 60_000).unref();
    },
    api: { ship: shipper.ship, afterDone: shipper.afterDone, poll: shipper.poll },
  };
};
