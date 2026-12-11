import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Agents only ever run in a worktree, so the target must be a git repo with a commit to branch from. */
export function assertGitRepo(repo: string): void {
  try {
    execFileSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: repo, stdio: "ignore" });
  } catch {
    throw new Error(`TARGET_REPO must be a git repository with at least one commit: ${repo}`);
  }
}

/** "Add a sub() function!" → "add-a-sub-function": lowercase ASCII letters, digits and dashes, cut at a word. */
export function slugify(text: string, max = 50): string {
  const s = text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1).lastIndexOf("-");
  return s.slice(0, cut > 0 ? cut : max).replace(/-$/, "");
}

/**
 * The ticket's name for people: its title as a slug, plus the end of its id, e.g. add-sub-function-650a.
 * The tail keeps two tickets with the same title apart, and finds the ticket on the board. A title with
 * no Latin letters or digits (Hebrew, say) has an empty slug, so it becomes ticket-650a.
 */
export function ticketName(title: string, id: string): string {
  return `${slugify(title) || "ticket"}-${id.split("-").pop()}`;
}

/** Creates branch agent/<ticket name> in its own worktree under root, which lives outside the target repo. */
export function createWorktree(repo: string, root: string, ticketId: string, title: string): { branch: string; worktree: string } {
  const branch = `agent/${ticketName(title, ticketId)}`;
  const dir = path.join(root, ticketId);
  execFileSync("git", ["worktree", "add", "-b", branch, dir, "HEAD"], { cwd: repo, stdio: "pipe" });
  return { branch, worktree: fs.realpathSync.native(dir) };
}
