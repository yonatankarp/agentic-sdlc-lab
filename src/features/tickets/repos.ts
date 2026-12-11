import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { isInside } from "../../core/permissions.ts";

/**
 * Which repositories tickets can work on: git repos found under the folders you name (REPO_ROOTS), GitHub repos
 * cloned into the lab's data folder, and TARGET_REPO if set. Nothing else: a request to the API (an agent's curl,
 * say) can't point the lab at your home folder or anywhere it likes.
 */
export interface RepoSettings {
  roots: string[]; // where to look for local repos
  clones: string; // where GitHub repos are cloned: <data>/repos/<owner>/<name>
  extra: string[]; // TARGET_REPO
}
export interface Repo {
  path: string;
  name: string;
  source: "local" | "github";
}

const SKIP = new Set(["node_modules", "build", "dist", "target", "vendor", "out"]);
const MAX_REPOS = 500;

/** "~/Projects,/work" → absolute paths of the folders that exist. */
export function repoRoots(value: string | undefined): string[] {
  const home = os.homedir();
  return (value ?? path.join(home, "Projects"))
    .split(",")
    .map((r) => r.trim().replace(/^~(?=$|[/\\])/, home))
    .filter((r) => r && fs.existsSync(r))
    .map((r) => fs.realpathSync.native(r));
}

/** Git repos (a .git folder: a worktree's .git file doesn't count) up to `depth` folders below each root. */
export function findRepos(roots: string[], depth = 3): string[] {
  const found: string[] = [];
  const walk = (dir: string, left: number) => {
    if (found.length >= MAX_REPOS) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // unreadable: skip it
    }
    if (entries.some((e) => e.name === ".git" && e.isDirectory())) return void found.push(dir); // not inside a repo
    if (left === 0) return;
    for (const e of entries) if (e.isDirectory() && !e.name.startsWith(".") && !SKIP.has(e.name)) walk(path.join(dir, e.name), left - 1);
  };
  for (const root of roots) walk(root, depth);
  return [...new Set(found)].sort();
}

export function listRepos(s: RepoSettings): Repo[] {
  const clones = fs.existsSync(s.clones) ? findRepos([s.clones], 2) : [];
  const local = findRepos(s.roots).filter((r) => !clones.includes(r));
  const extra = s.extra.filter((r) => !local.includes(r) && !clones.includes(r));
  return [
    ...[...extra, ...local].map((p) => ({ path: p, name: path.basename(p), source: "local" as const })),
    ...clones.map((p) => ({ path: p, name: path.relative(s.clones, p).split(path.sep).join("/"), source: "github" as const })),
  ];
}

/**
 * The repo a request names, if the lab may work on it: inside a root, a clone, or TARGET_REPO, and a git repo
 * with a commit. Throws a message for the user otherwise.
 */
export function resolveRepo(input: unknown, s: RepoSettings): string {
  if (typeof input !== "string" || !input) throw new Error("Choose a repository");
  let real: string;
  try {
    real = fs.realpathSync.native(input);
  } catch {
    throw new Error(`There is no folder ${input}`);
  }
  const allowed = s.extra.includes(real) || [...s.roots, s.clones].some((r) => fs.existsSync(r) && isInside(real, fs.realpathSync.native(r)));
  if (!allowed) throw new Error(`${real} is outside the folders the lab may use (REPO_ROOTS, or a GitHub repo added here)`);
  if (!fs.existsSync(path.join(real, ".git"))) throw new Error(`${real} is not a git repository`);
  try {
    execFileSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: real, stdio: "ignore" });
  } catch {
    throw new Error(`${real} has no commit yet: tickets branch from one`);
  }
  return real;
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

const run = promisify(execFile);

/**
 * Clones a GitHub repo into the lab's clones folder (or returns the existing clone). gh first, which brings your
 * GitHub login for private repos; plain git over https if gh isn't there.
 */
export async function cloneGitHub(input: string, s: RepoSettings): Promise<string> {
  const gh = parseGitHub(input);
  if (!gh) throw new Error(`Not a GitHub repository: ${input}. Use owner/name or a github.com link`);
  const dir = path.join(s.clones, gh.owner, gh.name);
  if (fs.existsSync(path.join(dir, ".git"))) return fs.realpathSync.native(dir);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const slug = `${gh.owner}/${gh.name}`;
  try {
    await run("gh", ["repo", "clone", slug, dir], { timeout: 10 * 60_000 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new Error(`Could not clone ${slug}: ${String((e as { stderr?: string }).stderr || (e as Error).message).trim()}`);
    }
    try {
      await run("git", ["clone", `https://github.com/${slug}.git`, dir], { timeout: 10 * 60_000 });
    } catch (e2) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new Error(`Could not clone ${slug}: ${String((e2 as { stderr?: string }).stderr || (e2 as Error).message).trim()}`);
    }
  }
  return fs.realpathSync.native(dir);
}

/**
 * What a ticket branches from, and what its review diff is measured against. A clone: GitHub's default branch
 * (fetch it first: see fetchClone), so a ticket never starts from a stale copy. A local repo: its current commit,
 * as before (your repo, your fetches).
 */
export function baseRef(repo: string, s: RepoSettings): string {
  return fs.existsSync(s.clones) && isInside(repo, fs.realpathSync.native(s.clones)) ? "refs/remotes/origin/HEAD" : "HEAD";
}

/** Brings a clone up to date with GitHub before a ticket branches from it. Local repos are left alone. */
export function fetchClone(repo: string, s: RepoSettings): void {
  if (baseRef(repo, s) !== "HEAD") execFileSync("git", ["fetch", "--quiet", "origin"], { cwd: repo, stdio: "pipe", timeout: 5 * 60_000 });
}

/** The branch name behind `ref` at ticket creation: HEAD's branch (null if detached), or a clone's default branch. */
export function branchOf(repo: string, ref: string): string | null {
  try {
    const name = execFileSync("git", ["symbolic-ref", "--quiet", "--short", ref], { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim();
    return ref === "HEAD" ? name : name.replace(/^origin\//, "");
  } catch {
    return null;
  }
}
