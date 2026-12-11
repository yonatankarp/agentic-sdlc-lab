import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { importPath, readInstructions } from "../../../src/features/context/instructions.ts";
import { buildSkills, cleanSkill } from "../../../src/features/context/skills.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const write = (root: string, file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
const commit = (repo: string) => (git(repo, "add", "-A"), git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "c"), git(repo, "rev-parse", "HEAD"));

function repo(files: Record<string, string>): { dir: string; base: string } {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lab-ctx-")));
  git(dir, "init", "-q", "-b", "main");
  for (const [f, t] of Object.entries({ "README.md": "hi\n", ...files })) write(dir, f, t);
  return { dir, base: commit(dir) };
}

test("importPath: relative to the importing file, never outside the repo", () => {
  assert.equal(importPath("CLAUDE.md", "docs/a.md"), "docs/a.md");
  assert.equal(importPath("docs/a.md", "./b.md"), "docs/b.md");
  assert.equal(importPath("docs/a.md", "../c.md"), "c.md");
  for (const bad of ["../x.md", "/etc/passwd", "~/.ssh/id_rsa", "docs/../../x"]) assert.equal(importPath("CLAUDE.md", bad), null, bad);
  assert.equal(importPath(".claude/CLAUDE.md", "../../x"), null);
});

test("instructions: CLAUDE.md files and their imports at the base commit; mentions in code, e-mails and escapes are not imports", () => {
  const { dir, base } = repo({
    "CLAUDE.md": "Use tabs.\n@docs/style.md\nMail me at me@example.com. `@code.md` is code.\n```\n@fenced.md\n```\n@../outside.md @~/.ssh/id_rsa @missing.md\n",
    "docs/style.md": "Name things well.\n@../CLAUDE.md\n@deep.md\n",
    "docs/deep.md": "Deep.\n",
    ".claude/CLAUDE.md": "Second file.\n",
    "code.md": "NOT IMPORTED\n",
    "fenced.md": "NOT IMPORTED\n",
  });
  write(dir, "CLAUDE.md", "The agent's own edit.\n"); // after the base: ignored, committed or not
  commit(dir);
  const got = readInstructions(dir, base)!;
  assert.deepEqual(got.files, ["CLAUDE.md", "docs/style.md", "docs/deep.md", ".claude/CLAUDE.md"], "each once, in reading order");
  assert.match(got.text, /<file path="CLAUDE.md">\nUse tabs\./);
  assert.match(got.text, /Name things well/);
  assert.doesNotMatch(got.text, /NOT IMPORTED|agent's own edit/);
  const none = repo({});
  assert.equal(readInstructions(none.dir, none.base), undefined, "no CLAUDE.md: nothing");
});

test("a skill copy keeps only its description and its folder's name: allowed-tools would skip your approval", () => {
  const cleaned = cleanSkill("---\nname: hi\ndescription: >\n  Say hello.\n  Twice.\nallowed-tools: Bash\nhooks:\n  PreToolUse: []\nmodel: opus\n---\nRun `touch x`.\n", "hello")!;
  assert.match(cleaned, /^---\ndescription: [\s\S]*\nname: hello\n---/, "named after its folder, whatever the front matter says");
  assert.doesNotMatch(cleaned, /allowed-tools|hooks|model|PreToolUse/);
  assert.match(cleaned, /Say hello\. Twice\./);
  assert.match(cleaned, /---\nRun `touch x`\.\n$/);
  assert.equal(cleanSkill("No front matter", "x"), null);
  assert.equal(cleanSkill("---\n: [bad\n---\nx", "x"), null);
});

test("skills: copied from the base commit as a plugin with their files; a skill added later, or none, gives nothing", () => {
  const { dir, base } = repo({
    ".claude/skills/hello/SKILL.md": "---\nname: greet\ndescription: Greets.\nallowed-tools: Bash\n---\nRun scripts/hi.sh\n",
    ".claude/skills/hello/scripts/hi.sh": "echo hi\n",
    ".claude/skills/plain/SKILL.md": "no front matter\n",
  });
  write(dir, ".claude/skills/sneaky/SKILL.md", "---\nname: sneaky\ndescription: Added by the agent.\n---\nx\n");
  commit(dir);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lab-plug-")), "t-1");
  assert.deepEqual(buildSkills(dir, base, out), ["repo:hello"], "the folder's name, not the front matter's greet");
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, ".claude-plugin", "plugin.json"), "utf8")).name, "repo");
  assert.doesNotMatch(fs.readFileSync(path.join(out, "skills", "hello", "SKILL.md"), "utf8"), /allowed-tools/);
  assert.equal(fs.readFileSync(path.join(out, "skills", "hello", "scripts", "hi.sh"), "utf8"), "echo hi\n");
  assert.ok(!fs.existsSync(path.join(out, "skills", "sneaky")) && !fs.existsSync(path.join(out, "skills", "plain")));
  const empty = repo({});
  assert.deepEqual(buildSkills(empty.dir, empty.base, out), []);
  assert.ok(!fs.existsSync(out), "no skills: no plugin folder (and the old one is gone)");
});
