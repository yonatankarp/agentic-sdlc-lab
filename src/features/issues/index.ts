import type { FeatureFactory } from "../../core/feature.ts";
import { type Gh, githubOrigin } from "../../core/git.ts";
import { HttpError, type Route } from "../../core/http.ts";
import type { StatusInfo } from "../../core/statuses.ts";
import type { Ticket } from "../../core/store.ts";
import { formSections, getIssue, listIssues, renderIssue } from "./github.ts";
import { prefillFrom, type PrefillForm } from "./prefill.ts";

/** The step a status shows on the issue, as a label; null: none (merged, the issue is closed). */
export function labelFor(status: string, info: StatusInfo | undefined, phase: string): string | null {
  if (status === "merged" || info?.step === "finished") return null;
  if (info?.column === "Needs you") return "agent: needs you";
  if (info?.column === "Stopped") return "agent: stopped";
  if (status === "pr_open") return "agent: pr open";
  if (status === "checking") return "agent: checks";
  const step = info?.step ?? phase;
  return `agent: ${{ spec: "spec", plan: "plan", review: "review", ship: "shipping" }[step] ?? "building"}`;
}

const LABEL_COLORS: Record<string, string> = {
  "agent: needs you": "d93f0b", "agent: stopped": "bfbfbf", "agent: pr open": "0e8a16",
};

export interface IssueSettings {
  gh: Gh;
  /** Is this a repo the lab offers (the tickets feature's rule)? Issues are only read for those. */
  allowed: (repo: string) => boolean;
}

interface Link {
  repo: string; // owner/name
  number: number;
  url: string;
}

/**
 * Step 07b: a ticket can start from a GitHub issue you pick in the new-ticket dialog. The server reads the issue with
 * gh (the agent gets text, not tracker tools), comments when the ticket starts and when its PR opens, and the PR
 * says "Closes" so GitHub closes the issue on merge.
 */
export const issues = ({ gh, allowed }: IssueSettings): FeatureFactory => (core) => {
  const { store } = core;
  const linkOf = (ticketId: string): Link | undefined => {
    const r = store.db.prepare("SELECT repo, number, url FROM ticket_issues WHERE ticket_id = ?").get(ticketId) as Link | undefined;
    return r && { repo: r.repo, number: r.number, url: r.url };
  };
  const origin = (repo: string): string => {
    if (!allowed(repo)) throw new HttpError(403, "That isn't one of the repos you can pick");
    const o = githubOrigin(repo);
    if (!o) throw new HttpError(404, "This repo isn't on GitHub");
    return `${o.owner}/${o.name}`;
  };
  // A comment is a courtesy: one that fails is logged on the ticket, and the ticket goes on.
  const comment = (t: Ticket, link: Link, text: string) =>
    gh(["issue", "comment", String(link.number), "-R", link.repo, "--body", text], t.repo).catch((e) =>
      core.addItem(t.id, { kind: "error", text: `Could not comment on ${link.repo}#${link.number}: ${String(e?.stderr || e?.message || e).trim()}`, meta: {} }));

  // The issue's label follows the ticket: one "agent: …" label at a time. Changes for a ticket go one after another
  // (statuses change faster than gh answers); a label the repo lacks is created the first time.
  // shortcut: a server restart's "interrupted" skips setStatus, so the label stays until the ticket moves again.
  const queues = new Map<string, Promise<void>>();
  const created = new Set<string>(); // repo + label
  const relabel = (t: Ticket, status: string) => {
    const link = linkOf(t.id);
    if (!link) return;
    const next = labelFor(status, core.statuses[status], t.phase);
    const run = async () => {
      const current = (store.db.prepare("SELECT label FROM ticket_issues WHERE ticket_id = ?").get(t.id) as { label: string | null }).label;
      if (current === next) return;
      try {
        if (next && !created.has(`${link.repo} ${next}`)) {
          await gh(["label", "create", next, "-R", link.repo, "--color", LABEL_COLORS[next] ?? "ededed", "--description", "Set by agentic-sdlc-lab", "--force"], t.repo);
          created.add(`${link.repo} ${next}`);
        }
        await gh(["issue", "edit", String(link.number), "-R", link.repo, ...(next ? ["--add-label", next] : []), ...(current ? ["--remove-label", current] : [])], t.repo);
        store.db.prepare("UPDATE ticket_issues SET label = ? WHERE ticket_id = ?").run(next, t.id);
      } catch (e) {
        core.addItem(t.id, { kind: "error", text: `Could not label ${link.repo}#${link.number}: ${String((e as any)?.stderr || (e as Error)?.message || e).trim()}`, meta: {} });
      }
    };
    const p = (queues.get(t.id) ?? Promise.resolve()).then(run);
    queues.set(t.id, p);
  };

  const routes: Route[] = [
    {
      method: "GET",
      path: "/api/issues",
      handle: async ({ url }) => {
        const repo = url.searchParams.get("repo") ?? "";
        const o = allowed(repo) ? githubOrigin(repo) : null;
        if (!o) return { github: null, issues: [] }; // not on GitHub: the dialog shows no picker
        const name = `${o.owner}/${o.name}`;
        return { github: name, issues: await listIssues(gh, name, repo) };
      },
    },
    {
      method: "GET",
      path: /^\/api\/issues\/(\d+)$/,
      handle: async ({ url, params }) => {
        const repo = url.searchParams.get("repo") ?? "";
        const name = origin(repo);
        const issue = await getIssue(gh, name, Number(params[0]), repo);
        // An issue filed through a form comes back as the matching intent form's answers (the tickets feature's forms),
        // with the comments after them (appendix). Otherwise the whole issue is the request, in Blank.
        const sections = formSections(issue.body);
        const forms = sections ? core.feature<{ forms: (repo: string) => PrefillForm[] }>("tickets")?.forms(repo) ?? [] : [];
        const prefill = prefillFrom(forms, sections);
        return {
          number: issue.number, title: issue.title, url: issue.url, request: renderIssue(name, issue),
          ...(prefill && { prefill, appendix: renderIssue(name, issue, { body: false }) }),
        };
      },
    },
  ];

  return {
    name: "issues",
    // label: the agent label the issue has now
    migrations: ["CREATE TABLE ticket_issues (ticket_id TEXT PRIMARY KEY, repo TEXT NOT NULL, number INTEGER NOT NULL, url TEXT NOT NULL, label TEXT)"],
    routes,
    fields: (t) => ({ issue: linkOf(t.id) ?? null }),
    on: {
      // The request says which issue (the dialog's picker); it's checked against the repo's own origin on GitHub.
      created(t, { body }) {
        const number = Number(body.issue);
        if (!Number.isInteger(number) || number < 1) return;
        const o = githubOrigin(t.repo);
        if (!o) return;
        const repo = `${o.owner}/${o.name}`;
        const link: Link = { repo, number, url: `https://github.com/${repo}/issues/${number}` };
        store.db.prepare("INSERT OR REPLACE INTO ticket_issues (ticket_id, repo, number, url) VALUES (?, ?, ?, ?)").run(t.id, repo, number, link.url);
        relabel(t, t.status);
        void comment(t, link, `An agent started on this issue in agentic-sdlc-lab (ticket \`${t.id}\`, branch \`${t.branch}\`). It will link its pull request here.`);
      },
      status: (t, s) => relabel(t, s),
    },
    api: {
      /** The line ship puts in the PR: GitHub closes the issue when the PR merges into the default branch. */
      prNote: (t: Ticket) => {
        const l = linkOf(t.id);
        return l && `Closes ${l.repo}#${l.number}`;
      },
      prOpened: (t: Ticket, url: string) => {
        const l = linkOf(t.id);
        if (l) void comment(t, l, `Pull request: ${url}`);
      },
    },
  };
};
