import { execFileSync } from "node:child_process";
import path from "node:path";

/** Where Claude Code looks for a repo's instructions, both at the root. Nested CLAUDE.md files are left out. */
export const INSTRUCTION_FILES = ["CLAUDE.md", ".claude/CLAUDE.md"];
const MAX_DEPTH = 5; // Claude Code's own limit for @imports
const MAX_CHARS = 40_000;

/** A file at a commit, or undefined if it isn't there. */
export function fileAt(worktree: string, commit: string, file: string): Buffer | undefined {
  try {
    return execFileSync("git", ["show", `${commit}:${file}`], { cwd: worktree, stdio: "pipe", maxBuffer: 16 * 1024 * 1024 });
  } catch {
    return undefined;
  }
}

/**
 * An @import's target as a repo path, or null when it would leave the repo (absolute, ~, or up past the root).
 * Relative to the importing file, like Claude Code.
 */
export function importPath(from: string, target: string): string | null {
  if (path.posix.isAbsolute(target) || target.startsWith("~")) return null;
  const p = path.posix.normalize(path.posix.join(path.posix.dirname(from), target));
  return p === ".." || p.startsWith("../") ? null : p;
}

/** `@path` mentions outside code (fences and `spans`), as Claude Code reads them. An e-mail address is not one. */
function mentions(text: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    for (const m of line.replace(/`[^`]*`/g, "").matchAll(/(?:^|\s)@([^\s`]+)/g)) out.push(m[1]);
  }
  return out;
}

/**
 * The repo's instructions at `commit` (the ticket's base, so the agent can't rewrite them mid-ticket): CLAUDE.md
 * files and what they @import, inside the repo only, each once. undefined: the repo has none.
 */
export function readInstructions(worktree: string, commit: string): { files: string[]; text: string } | undefined {
  const files: string[] = [];
  const parts: string[] = [];
  let size = 0;
  const visit = (file: string, depth: number) => {
    if (files.includes(file) || depth > MAX_DEPTH) return;
    const body = fileAt(worktree, commit, file)?.toString("utf8");
    if (body === undefined || body.includes("\0")) return; // not there, or not text: a mention, not an import
    files.push(file);
    const room = MAX_CHARS - size;
    if (room <= 0) return; // the cap is reached: the rest is left out (the last file kept says where it was cut)
    const kept = body.length > room ? `${body.slice(0, Math.max(room, 0))}\n[Cut here: the instructions are over ${MAX_CHARS} characters.]` : body;
    size += kept.length;
    parts.push(`<file path="${file}">\n${kept.trimEnd()}\n</file>`);
    for (const m of mentions(body)) {
      const p = importPath(file, m);
      if (p) visit(p, depth + 1);
    }
  };
  for (const f of INSTRUCTION_FILES) visit(f, 0);
  if (!files.length) return undefined;
  return {
    files,
    text: `This repository's own instructions, as they were when this ticket started. Follow them where they don't conflict with the task you were given.\n\n${parts.join("\n\n")}`,
  };
}
