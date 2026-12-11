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

/** Creates branch agent/<ticketId> in its own worktree under root, which lives outside the target repo. */
export function createWorktree(repo: string, root: string, ticketId: string): { branch: string; worktree: string } {
  const branch = `agent/${ticketId}`;
  const dir = path.join(root, ticketId);
  execFileSync("git", ["worktree", "add", "-b", branch, dir, "HEAD"], { cwd: repo, stdio: "pipe" });
  return { branch, worktree: fs.realpathSync.native(dir) };
}
