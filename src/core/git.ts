import { PRODUCT_SLUG } from "./product.ts";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";

// The server's own commits: hooks off (a worktree can set core.hooksPath to files the agent wrote, and
// post-commit hooks run even with --no-verify), no fsmonitor, no signing prompt. Its own identity, not yours.
export const GIT = [
  "-c", "core.fsmonitor=false",
  "-c", "commit.gpgsign=false",
  "-c", `user.name=${PRODUCT_SLUG}`,
  "-c", `user.email=${PRODUCT_SLUG}@localhost`,
];

/**
 * git as the server runs it in `cwd` (a worktree or a repo): GIT's settings, and hooks off on every OS. Hooks point
 * at a folder that doesn't exist, inside the repo's .git, where neither the agent (asks) nor a check (sandbox) can
 * create it. /dev/null would be C:\dev\null on Windows. Off for push and merge too: a repo can set core.hooksPath to
 * a tracked folder, and then the agent's files are the hooks.
 */
export function labGit(cwd: string): (...args: string[]) => string {
  const run = (args: string[]) => execFileSync("git", [...GIT, ...args], { cwd, encoding: "utf8", stdio: "pipe" });
  const noHooks = path.resolve(cwd, run(["rev-parse", "--git-common-dir"]).trim(), "lab-no-hooks");
  return (...args) => run(["-c", `core.hooksPath=${noHooks}`, ...args]);
}

/**
 * owner/name from "owner/name", "https://github.com/owner/name(.git)" or "git@github.com:owner/name.git"; null
 * otherwise. Neither part may start with "-": it reaches `gh repo clone` as an argument, where it would be an option.
 */
export function parseGitHub(input: string): { owner: string; name: string } | null {
  const m = input.trim().match(/^(?:(?:https:\/\/)?github\.com\/|git@github\.com:)?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.][A-Za-z0-9._-]{0,99}?)(?:\.git)?\/?$/);
  if (!m || m[2] === "." || m[2] === "..") return null;
  return { owner: m[1], name: m[2] };
}

/** owner/name when the repo's origin is on GitHub. The configured URL, not one rewritten by insteadOf. */
export function githubOrigin(repo: string): { owner: string; name: string } | null {
  try {
    return parseGitHub(execFileSync("git", ["config", "--get", "remote.origin.url"], { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim());
  } catch {
    return null; // no origin
  }
}

/** GitHub's CLI, with your gh login (ship opens PRs, issues reads them). Tests pass a fake. */
export type Gh = (args: string[], cwd: string) => Promise<string>;
const execFileAsync = promisify(execFile);
export const gh: Gh = async (args, cwd) => (await execFileAsync("gh", args, { cwd, timeout: 2 * 60_000 })).stdout;
