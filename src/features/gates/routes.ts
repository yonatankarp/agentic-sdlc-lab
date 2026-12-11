import type { Core } from "../../core/feature.ts";
import { found, HttpError, readJson, reply, type Route, text } from "../../core/http.ts";

type Decide = (kind: "spec" | "plan", ticketId: string, approve: boolean, feedback: string, edited?: string) => boolean;

/** Your verdict on the spec and the plan: approve, or send back with a reason. */
export function approvalRoutes(core: Core, decide: Decide): Route[] {
  const ticketOf = (id: string) => found(core.store.getTicket(id), "No such ticket");
  return [
    {
      method: "POST",
      path: /^\/api\/tickets\/([\w-]+)\/spec$/,
      handle: async ({ req, params: [id] }) => {
        const ticket = ticketOf(id);
        const body = await readJson(req);
        const approve = body.approve === true;
        const feedback = text(body.feedback, "feedback", 20_000, !approve); // sending a spec back needs a reason
        if (!decide("spec", ticket.id, approve, feedback)) throw new HttpError(409, "The ticket has no spec waiting for review");
        return reply(202, { ok: true });
      },
    },
    {
      method: "POST",
      path: /^\/api\/tickets\/([\w-]+)\/plan$/,
      handle: async ({ req, params: [id] }) => {
        const ticket = ticketOf(id);
        const body = await readJson(req);
        const approve = body.approve === true;
        const feedback = text(body.feedback, "feedback", 20_000, !approve); // sending a plan back needs a reason
        // As you edited it; "" = no checks; absent = the one the plan proposed.
        const checkCommand = body.checkCommand === undefined ? undefined : text(body.checkCommand, "checkCommand", 2_000, false);
        if (!decide("plan", ticket.id, approve, feedback, checkCommand)) throw new HttpError(409, "The ticket has no plan waiting for review");
        return reply(202, { ok: true });
      },
    },
  ];
}
