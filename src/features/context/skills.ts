import { PRODUCT_NAME } from "../../core/product.ts";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { fileAt } from "./instructions.ts";

const SKILLS_DIR = ".claude/skills";
/** The front matter a copied skill keeps, besides its name (its folder's). Anything else is dropped: `allowed-tools` would run tools without asking you. */
const KEPT = ["description"];
export const PLUGIN = "repo";

/**
 * A SKILL.md with only the kept front matter keys, named `name` (its folder's: the session lists it as repo:<that>
 * however the CLI names plugin skills). null if it has no front matter (Claude Code wouldn't load it).
 */
export function cleanSkill(text: string, name: string): string | null {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return null;
  let meta: unknown;
  try {
    meta = YAML.parse(m[1]);
  } catch {
    return null;
  }
  if (!meta || typeof meta !== "object") return null;
  const kept = { ...Object.fromEntries(KEPT.filter((k) => typeof (meta as Record<string, unknown>)[k] === "string").map((k) => [k, (meta as Record<string, unknown>)[k]])), name };
  return `---\n${YAML.stringify(kept)}---\n${m[2]}`;
}

/**
 * The repo's skills at `commit`, copied into `dir` as a local plugin, each SKILL.md cleaned (see KEPT); its other
 * files are copied as they are. Returns the skill names as the session lists them (`repo:name`); none: [] and no plugin.
 */
export function buildSkills(worktree: string, commit: string, dir: string): string[] {
  fs.rmSync(dir, { recursive: true, force: true });
  let listed: string;
  try {
    listed = execFileSync("git", ["ls-tree", "-r", "-z", "--name-only", commit, "--", `${SKILLS_DIR}/`], { cwd: worktree, encoding: "utf8", stdio: "pipe" });
  } catch {
    return [];
  }
  const names: string[] = [];
  const files = listed.split("\0").filter(Boolean);
  for (const file of files.filter((f) => /^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(f))) {
    const folder = path.posix.dirname(file);
    const name = path.posix.basename(folder);
    const skill = cleanSkill(fileAt(worktree, commit, file)?.toString("utf8") ?? "", name);
    if (skill === null) continue;
    const to = path.join(dir, "skills", name);
    for (const f of files.filter((f) => f.startsWith(`${folder}/`))) {
      const dest = path.join(to, ...path.posix.relative(folder, f).split("/"));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, f === file ? skill : (fileAt(worktree, commit, f) ?? ""));
    }
    names.push(`${PLUGIN}:${name}`);
  }
  if (!names.length) return fs.rmSync(dir, { recursive: true, force: true }), [];
  fs.mkdirSync(path.join(dir, ".claude-plugin"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: PLUGIN, description: `The ticket's repository's skills, copied by ${PRODUCT_NAME}` }));
  return names;
}
