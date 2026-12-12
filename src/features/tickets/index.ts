import { randomUUID } from "node:crypto";
import { found, HttpError, or, readJson, reply, type Routes, text } from "../../core/http.ts";
import { ticketModels } from "../../core/models.ts";
import type { Lab } from "../../core/runner.ts";
import type { Ticket } from "../../core/store.ts";
import { createWorktree } from "../../core/worktree.ts";
import { installCommand, installDeps } from "./deps.ts";
import { loadForms, renderAnswers } from "./intent.ts";
import { baseRef, branchOf, fetchClone, resolveRepo, type RepoSettings } from "./repos.ts";

export interface TicketDeps {
  lab: Lab;
  repos: RepoSettings;
  worktreeRoot: string;
}

/**
 * Tickets: the board's list, one ticket's detail, a new ticket, a follow-up message, cancel. Not a lab feature but
 * the lab's front door: it uses the lab (how a ticket begins, every feature's fields) and the repos you can pick.
 */
export function tickets({ lab, repos, worktreeRoot }: TicketDeps): Routes {
  const { store } = lab.core;
  const ticketOf = (id: string) => found(store.getTicket(id), "No such ticket");
  return {
    routes: [
      { method: "GET", path: "/api/tickets", handle: () => ({ tickets: store.listTickets().map(lab.view) }) },
      {
        method: "GET",
        path: /^\/api\/tickets\/([\w-]+)$/,
        handle: ({ params: [id] }) => {
          const ticket = ticketOf(id);
          return { ticket: lab.view(ticket), items: store.listItems(ticket.id), ...lab.detail(ticket) };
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
            // What a feature adds after the answers (issues: where they came from, and the issue's comments).
            const appendix = text(body.appendix, "appendix", 20_000, false);
            if (appendix) prompt += `\n\n${appendix}`;
            titlePrefix = form.title;
          } else prompt = text(body.prompt, "prompt", 20_000);
          const firstLine = prompt.split("\n").find((l) => l.trim() && !/^(#{1,6} |`{3,})/.test(l)) ?? prompt;
          const title = text(body.title, "title", 200, false) || (titlePrefix + firstLine.trim()).slice(0, 80);
          const chosen = await or(400, () => ticketModels(body.models, lab.core.models));
          const id = `t-${Date.now().toString(36)}-${randomUUID().slice(0, 4)}`;
          try {
            fetchClone(repo, repos); // a GitHub clone: branch from what's on GitHub now
          } catch (e) {
            throw new HttpError(502, `Could not fetch ${repo} from GitHub: ${(e as Error).message}`);
          }
          const base = baseRef(repo, repos);
          const { branch, worktree } = createWorktree(repo, worktreeRoot, id, title, base);
          const draft: Ticket = {
            id, repo, title, prompt, models: chosen, status: "queued", phase: "build", branch, worktree, sessionId: null, costUsd: 0, priorCostUsd: 0, createdAt: Date.now(),
          };
          const first = lab.begin(draft, { prompt, body }); // a feature's first phase (the spec, the plan), or the build
          const ticket = { ...draft, phase: first.phase };
          store.createTicket(ticket);
          lab.created(ticket, { baseBranch: branchOf(repo, base), body });
          lab.addItem(id, { kind: "user", text: prompt, meta: {} });
          lab.core.milestone(id, "ticket created");
          // A JavaScript repo's dependencies, so the agent's tests and the checks can run: then the first run.
          const install = installCommand(worktree);
          if (!install) lab.enqueue(id, first.prompt);
          else {
            const shown = install.join(" ");
            lab.addItem(id, { kind: "setup", text: `Installing dependencies: ${shown}`, meta: {} });
            // shortcut: Cancel can't stop a ticket while it installs (it isn't queued yet); add it if installs get slow.
            void installDeps(worktree, install).then(
              () => lab.addItem(id, { kind: "setup", text: `Installed dependencies: ${shown}`, meta: {} }),
              (e: Error) => lab.addItem(id, { kind: "setup", text: `Installing dependencies failed, so the agent works without them:\n${e.message}`, meta: { failed: true } }),
            ).finally(() => lab.enqueue(id, first.prompt));
          }
          return reply(201, lab.view(store.getTicket(id)!));
        },
      },
      {
        method: "POST",
        path: /^\/api\/tickets\/([\w-]+)\/messages$/,
        handle: async ({ req, params: [id] }) => {
          const ticket = ticketOf(id);
          if (!lab.statuses[ticket.status]?.followUp) throw new HttpError(409, "The ticket is still running");
          const prompt = text((await readJson(req)).prompt, "prompt", 20_000);
          lab.addItem(ticket.id, { kind: "user", text: prompt, meta: {} });
          lab.enqueue(ticket.id, prompt, { resume: true });
          return reply(202, { ok: true });
        },
      },
      {
        method: "POST",
        path: /^\/api\/tickets\/([\w-]+)\/cancel$/,
        handle: ({ params: [id] }) => (ticketOf(id), reply(lab.cancel(id) ? 202 : 409, { ok: true })),
      },
    ],
  };
}
