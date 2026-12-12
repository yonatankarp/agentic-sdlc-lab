import { PRODUCT_SLUG } from "../../core/product.ts";
import fs from "node:fs";
import path from "node:path";
import type { Item, Store, Ticket } from "../../core/store.ts";
import { labGit } from "../../core/git.ts";
import { when } from "../../core/markdown.ts";
import { ticketName } from "../../core/worktree.ts";

/** A feature's files of the trail, from the ticket and its items: name → Markdown, or null for none yet. */
export type Section = (ticket: Ticket, items: Item[]) => Record<string, string | null>;

/**
 * Each ticket's audit trail, committed to its branch next to the code (the SDLC playbook's artifacts):
 *   intent.md        what you asked for, in your words
 *   spec.md          the agreed requirements (what and why), every revision and its feedback
 *   plan.md          the approved implementation plan (how), the agreed checks, every revision
 *   verification.md  every check run and its result
 *   approvals.md     everything the agent asked to do, and your answer
 * The database is the source of truth. The server renders these files from it and commits them, so
 * an agent (or a check) that edits one is overwritten at the next commit, and the history shows it.
 */
export const ARTIFACTS_ROOT = path.join("docs", "agentic");

export function artifactDir(ticket: Ticket): string {
  return path.join(ARTIFACTS_ROOT, `${new Date(ticket.createdAt).toISOString().slice(0, 10)}-${ticketName(ticket.title, ticket.id)}`);
}



export function renderIntent(t: Ticket): string {
  return `# Intent: ${t.title}

| | |
|---|---|
| Ticket | \`${t.id}\` |
| Created | ${when(t.createdAt)} |
| Branch | \`${t.branch}\` |
| Models | ${Object.entries(t.models).map(([p, m]) => `${p}: ${m.tier} (${m.effort}), ${m.model}`).join(", ")} |

${t.prompt}
`;
}




export function renderApprovals(t: Ticket, items: Item[]): string | null {
  const requests = items.filter((i) => i.kind === "request");
  if (!requests.length) return null;
  const out = [`# Approvals: ${t.title}`, "", "What the agent asked to do that needed a human, and the answer.", "", "| Time | Tool | Request | Answer |", "|---|---|---|---|"];
  const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ").slice(0, 300);
  for (const r of requests) {
    const tool = String(r.meta.tool);
    const answers = r.meta.answers ? ` (${cell(JSON.stringify(r.meta.answers))})` : "";
    out.push(`| ${when(r.ts)} | ${tool} | \`${cell(tool === "Bash" ? String((r.meta.input as any)?.command ?? r.text) : r.text)}\` | ${r.meta.state}${answers} |`);
  }
  return out.join("\n") + "\n";
}


/**
 * Re-renders the ticket's artifacts from the database into its worktree and commits that folder only
 * (the agent's code stays uncommitted). Returns false when nothing changed.
 */
export function recordArtifacts(store: Store, ticketId: string, milestone: string, sections: Section[] = []): boolean {
  const t = store.getTicket(ticketId);
  if (!t) return false;
  const items = store.listItems(ticketId);
  const rel = artifactDir(t);
  const dir = path.join(t.worktree, rel);
  fs.mkdirSync(dir, { recursive: true });
  // The files every ticket has, then each feature's (spec.md, plan.md, verification.md, review.md).
  const files: Record<string, string | null> = Object.assign({ "intent.md": renderIntent(t) }, ...sections.map((f) => f(t, items)), { "approvals.md": renderApprovals(t, items) });
  for (const [name, text] of Object.entries(files)) if (text !== null) fs.writeFileSync(path.join(dir, name), text);

  const git = labGit(t.worktree);
  git("add", "--", rel);
  if (!git("status", "--porcelain", "--", rel).trim()) return false;
  // With paths, commit takes only those: whatever else the agent changed or staged stays as it is.
  git("commit", "--no-verify", "-m", `${PRODUCT_SLUG}: ${milestone} (${t.id})`, "--", rel);
  return true;
}
