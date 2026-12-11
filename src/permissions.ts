import fs from "node:fs";
import path from "node:path";
import { ARTIFACTS_ROOT } from "./artifacts.ts";

/** The only tools the agent is offered at all (the SDK `tools` option). Anything else does not exist for it. */
export const TOOLS = ["Read", "Glob", "Grep", "Edit", "Write", "Bash", "AskUserQuestion"];

/** The planning phase can look but not touch: nothing here writes or runs commands. */
export const PLAN_TOOLS = ["Read", "Glob", "Grep", "AskUserQuestion"];

/** The reviewer reads code and nothing else: no Bash, no questions (it reports, the build fixes). */
export const REVIEW_TOOLS = ["Read", "Glob", "Grep"];

/**
 * What counts as a test, matched against the path inside the worktree with / separators: test folders, and the
 * usual names (a.test.ts, a_spec.rb, b_test.go, FooTest.kt, test_x.py). Case-sensitive on purpose: FooTest.kt
 * is a test, latest.ts isn't. TEST_PATTERNS (comma-separated regular expressions) replaces the list.
 */
export const TEST_PATTERNS = [
  /(^|\/)(test|tests|__tests__|spec|specs)\//,
  /[._-](test|spec)s?\.[^/.]+$/,
  /[a-z0-9](Test|Tests|Spec|IT)\.[^/.]+$/,
  /(^|\/)test_[^/]*\.py$/,
];

/** True when a fix run's Edit or Write would change a test: then it asks you, so a fix can't make a check pass by weakening it. */
export function changesTest(tool: string, input: Record<string, unknown>, worktree: string, patterns: RegExp[]): boolean {
  if (tool !== "Edit" && tool !== "Write") return false;
  const p = input.file_path;
  if (typeof p !== "string") return false;
  const rel = relativeInside(p, worktree);
  return rel !== null && patterns.some((re) => re.test(rel.split(path.sep).join("/")));
}

/** Which input field holds the path for each file tool. */
const PATH_FIELD: Record<string, string> = {
  Read: "file_path",
  Edit: "file_path",
  Write: "file_path",
  Glob: "path",
  Grep: "path",
};

/** Bash commands that run without asking. Exact strings only: see the test for why a prefix or regex is unsafe. */
const SAFE_BASH = new Set(["git status", "git diff"]);

/**
 * Policy: file tools inside the ticket's worktree run without asking.
 * Everything else (Bash, questions, paths outside the worktree) waits for the human.
 */
export function decide(tool: string, input: Record<string, unknown>, worktree: string): "allow" | "ask" {
  if (tool === "Bash") return SAFE_BASH.has(String(input.command).trim()) ? "allow" : "ask";
  const field = PATH_FIELD[tool];
  if (!field) return "ask";
  const p = input[field];
  if (p === undefined && (tool === "Glob" || tool === "Grep")) return "allow"; // defaults to cwd, the worktree
  if (typeof p !== "string") return "ask";
  const rel = relativeInside(p, worktree);
  // The audit trail is written by the server, not the agent (lowercase: see below).
  const audit = ARTIFACTS_ROOT.toLowerCase() + path.sep;
  if ((tool === "Edit" || tool === "Write") && rel !== null && (rel.toLowerCase() + path.sep).startsWith(audit)) return "ask";
  // git reads its config (hooks, fsmonitor, pager...) through `.git`: whoever writes there can make `git status` run anything.
  // Lowercase because macOS file systems are case-insensitive: `.GIT/config` is the same file.
  return rel !== null && !rel.split(path.sep).some((s) => s.toLowerCase() === ".git") ? "allow" : "ask";
}

/** True if p (absolute, or relative to root) stays inside root after resolving `..` and symlinks. root must be a realpath. */
export function isInside(p: string, root: string): boolean {
  return relativeInside(p, root) !== null;
}

/** p's path relative to root after resolving `..` and symlinks, or null if it leaves root. */
function relativeInside(p: string, root: string): string | null {
  const rel = path.relative(root, realpathOfNearest(path.resolve(root, p)));
  return rel === "" || (rel.split(path.sep)[0] !== ".." && !path.isAbsolute(rel)) ? rel : null;
}

/** realpath that also works for files that don't exist yet (Write): resolve the nearest existing ancestor. */
function realpathOfNearest(p: string): string {
  const missing: string[] = [];
  let dir = p;
  while (!fs.existsSync(dir)) {
    const parent = path.dirname(dir);
    if (parent === dir) break;
    missing.unshift(path.basename(dir));
    dir = parent;
  }
  return path.join(fs.realpathSync.native(dir), ...missing);
}
