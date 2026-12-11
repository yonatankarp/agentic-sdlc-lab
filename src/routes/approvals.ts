import type { Answer, Runner } from "../agent.ts";
import { type Feature, found, HttpError, readJson, reply, text } from "../http.ts";
import type { Store } from "../store.ts";

/** Your answers: the spec and the plan (approve or send back), and the agent's tool requests and questions. */
export function approvals(store: Store, runner: Runner): Feature {
  const ticketOf = (id: string) => found(store.getTicket(id), "No such ticket");
  return {
    routes: [
      {
        method: "POST",
        path: /^\/api\/tickets\/([\w-]+)\/spec$/,
        handle: async ({ req, params: [id] }) => {
          const ticket = ticketOf(id);
          const body = await readJson(req);
          const approve = body.approve === true;
          const feedback = text(body.feedback, "feedback", 20_000, !approve); // sending a spec back needs a reason
          if (!runner.reviewSpec(ticket.id, approve, feedback)) throw new HttpError(409, "The ticket has no spec waiting for review");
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
          if (!runner.reviewPlan(ticket.id, approve, feedback, checkCommand)) throw new HttpError(409, "The ticket has no plan waiting for review");
          return reply(202, { ok: true });
        },
      },
      {
        method: "POST",
        path: /^\/api\/requests\/([\w-]+)$/,
        handle: async ({ req, params: [id] }) => {
          const body = await readJson(req);
          const answers = body.answers && typeof body.answers === "object" ? (body.answers as Record<string, string>) : undefined;
          const answer: Answer = { allow: body.allow === true, answers, message: text(body.message, "message", 2_000, false) };
          if (!runner.answer(id, answer)) throw new HttpError(404, "No pending request with that id");
          return { ok: true };
        },
      },
    ],
  };
}
