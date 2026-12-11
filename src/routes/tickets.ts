import { randomUUID } from "node:crypto";
import type { Runner } from "../agent.ts";
import { type Feature, found, HttpError, or, readJson, reply, text } from "../http.ts";
import { loadForms, renderAnswers } from "../intent.ts";
import { type ModelSettings, ticketModels } from "../models.ts";
import { planPrompt, specPrompt } from "../phases.ts";
import { baseRef, branchOf, fetchClone, resolveRepo, type RepoSettings } from "../repos.ts";
import { STATUSES } from "../statuses.ts";
import type { Store, Ticket } from "../store.ts";
import { createWorktree } from "../worktree.ts";

export interface TicketDeps {
  store: Store;
  runner: Runner;
  repos: RepoSettings;
  models: ModelSettings;
  worktreeRoot: string;
  /** What other features add to a ticket's detail view (Feature.detail), in order. */
  details: NonNullable<Feature["detail"]>[];
}

/** Tickets: the board's list, one ticket's detail, a new ticket, a follow-up message, cancel. */
export function tickets({ store, runner, repos, models, worktreeRoot, details }: TicketDeps): Feature {
  const ticketOf = (id: string) => found(store.getTicket(id), "No such ticket");
  return {
    routes: [
      { method: "GET", path: "/api/tickets", handle: () => ({ tickets: store.listTickets() }) },
      {
        method: "GET",
        path: /^\/api\/tickets\/([\w-]+)$/,
        handle: ({ params: [id] }) => {
          const ticket = ticketOf(id);
          return Object.assign({ ticket, items: store.listItems(ticket.id) }, ...details.map((d) => d(ticket)));
        },
      },
      {
        method: "POST",
        path: "/api/tickets",
        handle: async ({ req }) => {
          const body = await readJson(req);
          const repo = await or(400, () => resolveRepo(body.repo, repos));
          // A filled-in intent form (checked against the form, written as Markdown), or free text ("Blank", curl).
          let prompt: string;
          let titlePrefix = "";
          if (body.form !== undefined) {
            const form = loadForms(repo).forms.find((f) => f.id === body.form);
            if (!form) throw new HttpError(400, `There is no intent form "${String(body.form)}"`);
            prompt = await or(400, () => renderAnswers(form, body.answers as Record<string, unknown>));
            titlePrefix = form.title;
          } else prompt = text(body.prompt, "prompt", 20_000);
          const firstLine = prompt.split("\n").find((l) => l.trim() && !/^(#{1,6} |`{3,})/.test(l)) ?? prompt;
          const title = text(body.title, "title", 200, false) || (titlePrefix + firstLine.trim()).slice(0, 80);
          const chosen = await or(400, () => ticketModels(body.models, models));
          const specFirst = body.specFirst !== false; // requirements first unless you untick it (small fixes)
          const id = `t-${Date.now().toString(36)}-${randomUUID().slice(0, 4)}`;
          try {
            fetchClone(repo, repos); // a GitHub clone: branch from what's on GitHub now
          } catch (e) {
            throw new HttpError(502, `Could not fetch ${repo} from GitHub: ${(e as Error).message}`);
          }
          const base = baseRef(repo, repos);
          const { branch, worktree } = createWorktree(repo, worktreeRoot, id, title, base);
          const ticket: Ticket = {
            id, repo, baseBranch: branchOf(repo, base), prUrl: null, title, prompt, models: chosen, status: "queued", phase: specFirst ? "spec" : "plan",
            branch, worktree, sessionId: null, checkCommand: null, costUsd: 0, priorCostUsd: 0, createdAt: Date.now(),
          };
          store.createTicket(ticket);
          runner.addItem(id, { kind: "user", text: prompt, meta: {} });
          runner.record(id, "ticket created");
          runner.enqueue(id, specFirst ? specPrompt(prompt) : planPrompt(prompt), false);
          return reply(201, store.getTicket(id));
        },
      },
      {
        method: "POST",
        path: /^\/api\/tickets\/([\w-]+)\/messages$/,
        handle: async ({ req, params: [id] }) => {
          const ticket = ticketOf(id);
          if (!STATUSES[ticket.status].followUp) throw new HttpError(409, "The ticket is still running");
          const prompt = text((await readJson(req)).prompt, "prompt", 20_000);
          runner.addItem(ticket.id, { kind: "user", text: prompt, meta: {} });
          runner.enqueue(ticket.id, prompt, true);
          return reply(202, { ok: true });
        },
      },
      {
        method: "POST",
        path: /^\/api\/tickets\/([\w-]+)\/cancel$/,
        handle: ({ params: [id] }) => (ticketOf(id), reply(runner.cancel(id) ? 202 : 409, { ok: true })),
      },
    ],
  };
}
