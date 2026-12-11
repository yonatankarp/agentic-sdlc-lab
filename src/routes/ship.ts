import fs from "node:fs";
import { type Feature, found, HttpError, or } from "../http.ts";
import { githubOrigin, type Shipper } from "../ship.ts";
import type { Store, Ticket } from "../store.ts";

/** The change as a diff, and Ship (a PR, or a local merge). The detail says which: `github`. */
export function shipping(store: Store, shipper: Shipper, changeOf: (t: Ticket) => string): Feature {
  const ticketOf = (id: string) => found(store.getTicket(id), "No such ticket");
  return {
    detail: (ticket) => ({ github: !!githubOrigin(ticket.repo) }),
    routes: [
      {
        method: "GET",
        path: /^\/api\/tickets\/([\w-]+)\/diff$/,
        handle: ({ params: [id] }) => {
          const ticket = ticketOf(id);
          if (!fs.existsSync(ticket.worktree)) throw new HttpError(410, ticket.prUrl ? `The worktree is removed: see ${ticket.prUrl}` : "The worktree is removed");
          return { diff: changeOf(ticket) };
        },
      },
      {
        method: "POST",
        path: /^\/api\/tickets\/([\w-]+)\/ship$/,
        handle: async ({ params: [id] }) => {
          const ticket = ticketOf(id);
          await or(409, () => shipper.ship(ticket.id));
          return store.getTicket(ticket.id);
        },
      },
    ],
  };
}
