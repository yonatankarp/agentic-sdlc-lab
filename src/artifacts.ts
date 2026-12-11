import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Item, Store, Ticket } from "./store.ts";
import { ticketName } from "./worktree.ts";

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

const when = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19) + " UTC";

/** A fence longer than any backtick run inside, so agent output can't close it early. */
function fenced(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${text.replace(/\n$/, "")}\n${fence}`;
}

/**
 * The intent template, from the playbook's intent.md. You fill what you know; empty sections are dropped.
 * A repo can commit its own at INTENT_TEMPLATE_PATH, like an organization's agreed template.
 */
export const INTENT_TEMPLATE = ["Problem", "Proposed outcome", "Affected users and systems", "Constraints", "Open questions"]
  .map((h) => `## ${h}\n\n`)
  .join("\n");
export const INTENT_TEMPLATE_PATH = path.join(ARTIFACTS_ROOT, "templates", "intent.md");

/** The repo's committed template (HEAD, so an agent's uncommitted or unmerged edits don't count), else the built-in. */
export function intentTemplate(repo: string): string {
  try {
    return execFileSync("git", [...GIT, "show", `HEAD:${INTENT_TEMPLATE_PATH}`], { cwd: repo, encoding: "utf8", stdio: "pipe" });
  } catch {
    return INTENT_TEMPLATE;
  }
}

/**
 * Drops headings with nothing under them (unless a deeper heading follows), and their blank lines, so an
 * untouched template is empty. Everything else stays as written. Lines in code fences are never headings.
 */
export function dropEmptySections(text: string): string {
  const lines = text.split("\n");
  let fence = false;
  const level = lines.map((l) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    return fence ? 0 : (/^(#{1,6}) /.exec(l)?.[1].length ?? 0);
  });
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (level[i]) {
      let j = i + 1;
      while (j < lines.length && !level[j] && !lines[j].trim()) j++;
      if (j === lines.length || (level[j] && level[j] <= level[i])) {
        i = j - 1; // skip the heading and its blank lines
        continue;
      }
    }
    out.push(lines[i]);
  }
  return out.join("\n").trim();
}

export function renderIntent(t: Ticket): string {
  return `# Intent: ${t.title}

| | |
|---|---|
| Ticket | \`${t.id}\` |
| Created | ${when(t.createdAt)} |
| Branch | \`${t.branch}\` |
| Model | ${t.model} |

${t.prompt}
`;
}

/** spec.md (requirements: what and why) or plan.md (implementation: how), with the revision history. */
export function renderDoc(t: Ticket, items: Item[], kind: "spec" | "plan"): string | null {
  const plans = items.filter((i) => i.kind === kind);
  if (!plans.length) return null;
  const current = plans.at(-1)!;
  const state = String(current.meta.state);
  const name = kind === "spec" ? "Spec" : "Plan";
  const out = [`# ${name}: ${t.title}`, "", "| | |", "|---|---|", `| Ticket | \`${t.id}\` |`, `| State | ${state.replace("_", " ")} |`];
  if (kind === "plan") {
    const command = typeof current.meta.checkCommand === "string" ? current.meta.checkCommand : "";
    out.push(`| Checks | ${command ? `\`${command.replace(/\|/g, "\\|")}\`` : "none"} |`);
  }
  out.push(`| Versions | ${plans.length} |`);
  if (current.meta.feedback) out.push("", "## Note from the reviewer", "", String(current.meta.feedback));
  out.push("", `## ${name}`, "", current.text);
  if (plans.length > 1) {
    out.push("", "## Earlier versions", "");
    plans.slice(0, -1).forEach((p, i) => {
      out.push(`### Version ${i + 1}: ${String(p.meta.state).replace("_", " ")}, ${when(p.ts)}`, "");
      if (p.meta.feedback) out.push(`Feedback: ${p.meta.feedback}`, "");
      out.push(`<details><summary>${name} text</summary>`, "", p.text, "", "</details>", "");
    });
  }
  return out.join("\n") + "\n";
}

export function renderVerification(t: Ticket, items: Item[]): string | null {
  const checks = items.filter((i) => i.kind === "check");
  if (!checks.length) return null;
  const out = [`# Verification: ${t.title}`, "", "| # | Time | Round | Result | Exit | Duration |", "|---|---|---|---|---|---|"];
  checks.forEach((c, i) => {
    const m = c.meta;
    const result = m.passed ? "passed" : m.timedOut ? "timed out" : "failed";
    out.push(`| ${i + 1} | ${when(c.ts)} | ${m.fixRound ? `after fix ${m.fixRound}` : "build"} | ${result} | ${m.exitCode ?? "-"} | ${(Number(m.durationMs) / 1000).toFixed(1)}s |`);
  });
  checks.forEach((c, i) => {
    out.push("", `## Run ${i + 1}`, "", `Command: \`${c.meta.command}\``, "", "End of the output:", "", fenced(c.text || "(no output)"));
  });
  return out.join("\n") + "\n";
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

// The server's own commits: hooks off (a worktree can set core.hooksPath to files the agent wrote, and
// post-commit hooks run even with --no-verify), no fsmonitor, no signing prompt. Its own identity, not yours.
const GIT = [
  "-c", "core.fsmonitor=false",
  "-c", "commit.gpgsign=false",
  "-c", "user.name=agentic-sdlc-lab",
  "-c", "user.email=agentic-sdlc-lab@localhost",
];

/**
 * Re-renders the ticket's artifacts from the database into its worktree and commits that folder only
 * (the agent's code stays uncommitted). Returns false when nothing changed.
 */
export function recordArtifacts(store: Store, ticketId: string, milestone: string): boolean {
  const t = store.getTicket(ticketId);
  if (!t) return false;
  const items = store.listItems(ticketId);
  const rel = artifactDir(t);
  const dir = path.join(t.worktree, rel);
  fs.mkdirSync(dir, { recursive: true });
  const files: Record<string, string | null> = {
    "intent.md": renderIntent(t),
    "spec.md": renderDoc(t, items, "spec"),
    "plan.md": renderDoc(t, items, "plan"),
    "verification.md": renderVerification(t, items),
    "approvals.md": renderApprovals(t, items),
  };
  for (const [name, text] of Object.entries(files)) if (text !== null) fs.writeFileSync(path.join(dir, name), text);

  const run = (args: string[]) => execFileSync("git", [...GIT, ...args], { cwd: t.worktree, encoding: "utf8", stdio: "pipe" });
  // Hooks off on every OS: point git at a hooks folder that doesn't exist, inside the repo's .git, where
  // neither the agent (asks) nor a check (sandbox) can create it. /dev/null would be C:\dev\null on Windows.
  const noHooks = path.resolve(t.worktree, run(["rev-parse", "--git-common-dir"]).trim(), "lab-no-hooks");
  const git = (...args: string[]) => run(["-c", `core.hooksPath=${noHooks}`, ...args]);
  git("add", "--", rel);
  if (!git("status", "--porcelain", "--", rel).trim()) return false;
  // With paths, commit takes only those: whatever else the agent changed or staged stays as it is.
  git("commit", "--no-verify", "-m", `agentic-lab: ${milestone} (${t.id})`, "--", rel);
  return true;
}
