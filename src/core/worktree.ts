import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Agents only ever run in a worktree, so the target must be a git repo with a commit to branch from. */
export function assertGitRepo(repo: string): void {
  try {
    execFileSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: repo, stdio: "ignore" });
  } catch {
    throw new Error(`Not a git repository with at least one commit: ${repo}`);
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
export function createWorktree(repo: string, root: string, ticketId: string, title: string, base = "HEAD"): { branch: string; worktree: string } {
  const branch = `agent/${ticketName(title, ticketId)}`;
  const dir = path.join(root, ticketId);
  execFileSync("git", ["worktree", "add", "-b", branch, dir, base], { cwd: repo, stdio: "pipe" });
  return { branch, worktree: fs.realpathSync.native(dir) };
}

/** The commit the ticket's branch started from: where it left `baseRef` (the repo's HEAD, or a clone's default branch). */
export function baseCommit(repo: string, worktree: string, baseRef = "HEAD"): string {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  return git(worktree, "merge-base", "HEAD", git(repo, "rev-parse", baseRef));
}

/**
 * The ticket's change, for the reviewer: everything in the worktree that differs from where the branch left
 * `base` (the repo's current commit, or a clone's GitHub default branch; committed or not), plus new files, which `git diff` doesn't list. Paths in
 * `exclude` are left out (the audit trail: the server wrote it). Cut at `max` characters, with a note saying so.
 */
export function reviewDiff(repo: string, worktree: string, baseRef = "HEAD", max = 150_000, exclude: string[] = []): string {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const base = baseCommit(repo, worktree, baseRef);
  const skip = exclude.map((p) => `:(exclude)${p}`);
  let diff = git(worktree, "diff", base, "--", ".", ...skip);
  for (const file of git(worktree, "ls-files", "--others", "--exclude-standard", "-z", "--", ".", ...skip).split("\0").filter(Boolean)) {
    const text = fs.readFileSync(path.join(worktree, file), "utf8");
    const body = text.includes("\0") ? "Binary file\n" : text.split("\n").map((l) => `+${l}`).join("\n") + "\n";
    diff += `diff --git a/${file} b/${file}\nnew file\n--- /dev/null\n+++ b/${file}\n${body}`;
  }
  return diff.length > max ? `${diff.slice(0, max)}\n\n[The diff is cut here: ${diff.length} characters in all. Read the files for the rest.]` : diff;
}
