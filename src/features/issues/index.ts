import type { FeatureFactory } from "../../core/feature.ts";
import { type Gh, githubOrigin } from "../../core/git.ts";
import { HttpError, type Route } from "../../core/http.ts";
import type { Ticket } from "../../core/store.ts";
import { formSections, getIssue, listIssues, renderIssue } from "./github.ts";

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
        // An issue filed through a form comes back as its sections, for the dialog to put into the matching form;
        // then the comments go after the answers (appendix). Otherwise the whole issue is the request.
        const sections = formSections(issue.body);
        return {
          number: issue.number, title: issue.title, url: issue.url,
          request: renderIssue(name, issue), sections, appendix: sections && renderIssue(name, issue, { body: false }),
        };
      },
    },
  ];

  return {
    name: "issues",
    migrations: ["CREATE TABLE ticket_issues (ticket_id TEXT PRIMARY KEY, repo TEXT NOT NULL, number INTEGER NOT NULL, url TEXT NOT NULL)"],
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
        void comment(t, link, `An agent started on this issue in agentic-sdlc-lab (ticket \`${t.id}\`, branch \`${t.branch}\`). It will link its pull request here.`);
      },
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
