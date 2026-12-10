import fs from "node:fs";
import path from "node:path";

/** The only tools the agent is offered at all (the SDK `tools` option). Anything else does not exist for it. */
export const TOOLS = ["Read", "Glob", "Grep", "Edit", "Write", "Bash", "AskUserQuestion"];

/** Which input field holds the path for each file tool. */
const PATH_FIELD: Record<string, string> = {
  Read: "file_path",
  Edit: "file_path",
  Write: "file_path",
  Glob: "path",
  Grep: "path",
};

/**
 * Policy: file tools inside the ticket's worktree run without asking.
 * Everything else (Bash, questions, paths outside the worktree) waits for the human.
 */
export function decide(tool: string, input: Record<string, unknown>, worktree: string): "allow" | "ask" {
  const field = PATH_FIELD[tool];
  if (!field) return "ask";
  const p = input[field];
  if (p === undefined && (tool === "Glob" || tool === "Grep")) return "allow"; // defaults to cwd, the worktree
  return typeof p === "string" && isInside(p, worktree) ? "allow" : "ask";
}

/** True if p (absolute, or relative to root) stays inside root after resolving `..` and symlinks. root must be a realpath. */
export function isInside(p: string, root: string): boolean {
  const rel = path.relative(root, realpathOfNearest(path.resolve(root, p)));
  return rel === "" || (rel.split(path.sep)[0] !== ".." && !path.isAbsolute(rel));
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
  return path.join(fs.realpathSync(dir), ...missing);
}
