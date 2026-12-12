import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = process.cwd();
const files = () =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
    .split("\n").filter((f) => f && fs.existsSync(path.join(root, f)));
const md = () => files().filter((f) => f.endsWith(".md"));
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");

// Built from parts so this file doesn't match itself.
const OLD = [["agentic", "sdlc", "lab"].join("-"), ["agentic", "sdlc", "lab"].join(" "), ["agentic", "lab"].join("-")];
const OLD_TITLE = ["Upgrading from Agentic", "SDLC Lab"].join(" ");

test("relative links in Markdown point at existing files", () => {
  const broken: string[] = [];
  for (const f of md().filter((f) => !f.startsWith("docs/agentic/"))) {
    for (const m of read(f).matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (target.startsWith("http") || target.startsWith("mailto:") || target.startsWith("#")) continue;
      const p = path.resolve(root, path.dirname(f), target.split("#")[0]);
      if (!fs.existsSync(p)) broken.push(`${f} -> ${target}`);
    }
  }
  assert.deepEqual(broken, []);
});

test("the old name appears only in the design notes, the upgrade note, eval results and audit trails", () => {
  const allowed = ["docs/design-notes/", "docs/agentic/", "evals/results/", "docs/guide/upgrading.md"];
  const bad: string[] = [];
  for (const f of files()) {
    if (f.endsWith(".png") || f === "package-lock.json" || allowed.some((a) => f.startsWith(a))) continue;
    let text = read(f).toLowerCase();
    if (f === "README.md" || f === "docs/guide/README.md") text = text.replaceAll(OLD_TITLE.toLowerCase(), "");
    if (OLD.some((o) => text.includes(o))) bad.push(f);
  }
  assert.deepEqual(bad, []);
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.name, "sdlcopilot");
  assert.equal(lock.packages[""].name, "sdlcopilot");
});

test("package.json is named sdlcopilot", () => {
  assert.equal(JSON.parse(read("package.json")).name, "sdlcopilot");
});

test("README: sections in order, badges, screenshots, no developer content", () => {
  const readme = read("README.md");
  const lines = readme.split("\n");
  assert.equal(lines[0], "# SDLCopilot");
  assert.deepEqual(lines.filter((l) => l.startsWith("## ")).map((l) => l.slice(3)),
    ["Requirements", "Install and first start", "Your first ticket", "Common settings", "Documentation"]);
  for (const url of [
    "https://github.com/yonatankarp/sdlcopilot/actions/workflows/test.yml/badge.svg?branch=main",
    "https://img.shields.io/badge/node-24%2B-339933?logo=node.js&logoColor=white",
    "https://img.shields.io/badge/platforms-macOS%20%7C%20Linux%20%7C%20Windows%20%28alpha%29-lightgrey",
    "https://img.shields.io/badge/built%20with-Claude%20Agent%20SDK-D97757",
  ]) assert.ok(readme.includes(url), url);
  assert.ok(!/img\.shields\.io\/(npm|github\/license|codecov|coveralls)/.test(readme));
  for (const n of ["board.png", "new-ticket.png", "approval.png", "review-ship.png"]) {
    assert.match(readme, new RegExp(`!\\[[^\\]]+\\]\\(docs/images/${n.replace(".", "\\.")}\\)`), n);
    assert.ok(fs.statSync(path.join(root, "docs/images", n)).size > 0, n);
  }
  assert.ok(readme.indexOf("docs/images/board.png") < readme.indexOf("## Install and first start"));
  for (const s of ["npm test", "npm run e2e", "npm run check", "| Step |", "src/core/"]) assert.ok(!readme.includes(s), s);
  for (const l of ["docs/guide/README.md", "docs/development.md", "docs/design-notes/README.md"]) assert.ok(readme.includes(`](${l})`), l);
});

test("the user guide covers every topic", () => {
  const pages = ["getting-started", "configuration", "board", "repositories", "intent-forms", "github-issues", "gates", "models", "checks",
    "review", "shipping", "audit-trail", "repo-context", "debug", "security", "evals", "troubleshooting", "upgrading"];
  const index = read("docs/guide/README.md");
  for (const p of pages) assert.ok(index.includes(`](${p}.md)`), p);
  const config = read("docs/guide/configuration.md");
  for (const v of "REPO_ROOTS, TARGET_REPO, DATA_DIR, PORT, OPEN_BROWSER, MAX_TURNS, MAX_BUDGET_USD, VERIFY_ALLOWED_DOMAINS, CHECK_TIMEOUT_MIN, MAX_FIX_ROUNDS, TIER_SPEC, TIER_PLAN, TIER_BUILD, TIER_REVIEW, PR_POLL_MIN, MAX_REVIEW_ROUNDS, TEST_PATTERNS, MODEL_STRONG, MODEL_BALANCED, MODEL_FAST".split(", ")) {
    assert.ok(config.includes(v), v);
  }
  assert.ok(config.includes("~/.sdlcopilot"));
  const checks = read("docs/guide/checks.md");
  assert.ok(checks.includes("VERIFY_ALLOWED_DOMAINS") && checks.includes("repo.maven.apache.org"));
  for (const f of files().filter((f) => f.startsWith("docs/guide/"))) assert.ok(!/kotlin/i.test(read(f)), f);
});

test("the upgrade note covers the rename", () => {
  const t = read("docs/guide/upgrading.md");
  for (const s of ["~/.sdlcopilot", `DATA_DIR=~/.${["agentic", "sdlc", "lab"].join("-")}`, "X-SDLCopilot-Token", "sdlcopilot <sdlcopilot@localhost>", "docs/agentic/"]) {
    assert.ok(t.includes(s), s);
  }
});

test("design notes keep every step and lesson", () => {
  const steps = ["01-foundation", "02-plan-gate", "02b-api-token", "03-verify", "03b-artifacts", "03c-spec", "03d-intent-template", "03e-phase-models",
    "04-review", "04b-repos", "05-ship", "06-observe", "06b-evals", "06c-slices", "06d-new-ticket-dialog", "06e-design", "06f-features", "07-context", "07b-issues"];
  for (const s of steps) assert.ok(fs.existsSync(path.join(root, "docs/design-notes/steps", `${s}.md`)), s);
  assert.ok(fs.existsSync(path.join(root, "docs/design-notes/lessons/03-agent-loop.md")));
  assert.ok(!fs.existsSync(path.join(root, "docs/steps")) && !fs.existsSync(path.join(root, "docs/lessons")));
  const index = read("docs/design-notes/README.md");
  assert.ok(index.includes("| Step |") && /^\| 08 \|/m.test(index) && index.includes("previously called"));
});

test("developer doc has layout, commands and screenshots", () => {
  const t = read("docs/development.md");
  for (const s of ["src/core/", "npm test", "npm run e2e", "npx playwright install chromium", "npm run check", "npm run screenshots"]) assert.ok(t.includes(s), s);
});
