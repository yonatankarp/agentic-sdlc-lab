import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { startServer } from "../../src/app.ts";
import type { Gh } from "../../src/core/git.ts";
import type { QueryFn } from "../../src/core/runner.ts";
import { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { startFakeModel } from "./fake-model.ts";

// The lab for the end-to-end tests: the real server and page, with a fake agent, a fake gh and checks that pass.
// With E2E_MODEL=1 only the model is fake: the real Agent SDK runs against fake-model.ts, and checks run in the
// real sandbox. One repo whose origin reads as GitHub (pushes land in a local bare repo), so tickets ship as pull
// requests. What gh was asked goes to gh-calls.jsonl, for the tests to read. Started by playwright.config.ts.

const dir = process.env.E2E_DIR!;
// Nothing here may reach your GitHub. The lab's gh is the fake below; this makes any real gh the agent might run
// (its Bash) fail its login instead of acting as you. Pushes go to the local bare repo (insteadOf, below).
Object.assign(process.env, { GH_TOKEN: "e2e-no-access", GITHUB_TOKEN: "e2e-no-access" });
fs.rmSync(dir, { recursive: true, force: true });
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", ...args], { cwd, stdio: "pipe" });
const repo = path.join(dir, "repos", "demo");
fs.mkdirSync(repo, { recursive: true });
git(dir, "init", "-q", "--bare", "-b", "main", "github.git");
git(repo, "init", "-q", "-b", "main");
fs.writeFileSync(path.join(repo, "math.js"), "export const add = (a, b) => a - b;\n");
// A JavaScript repo with a dependency (from a folder: no network), so each ticket installs it into its worktree.
fs.mkdirSync(path.join(repo, "dep"));
fs.writeFileSync(path.join(repo, "dep", "package.json"), '{"name":"dep","version":"1.0.0"}');
fs.writeFileSync(path.join(repo, "package.json"), '{"name":"demo","version":"1.0.0","type":"module","dependencies":{"dep":"file:dep"}}');
fs.writeFileSync(path.join(repo, ".gitignore"), "node_modules/\n");
execFileSync("npm", ["install", "--package-lock-only", "--offline", "--no-audit", "--no-fund"], { cwd: repo, stdio: "pipe", shell: process.platform === "win32" });
git(repo, "add", "-A");
git(repo, "commit", "-qm", "init");
git(repo, "remote", "add", "origin", "https://github.com/octo/demo.git");
git(repo, "config", `url.${path.join(dir, "github.git")}.insteadOf`, "https://github.com/octo/demo.git");
git(repo, "push", "-q", "origin", "main");

const result = (structured: unknown) => ({ type: "result", subtype: "success", result: "ok", structured_output: structured, total_cost_usd: 0.01, num_turns: 1, session_id: "e2e" });

/**
 * The agent: answers each phase by its output schema; the build fixes add(). Words in the request pick a test's path:
 * "[asks]" makes the build ask to run a command and ask a question; a follow-up "[also]" adds a file; a spec
 * revision (the feedback "Shorter, please") comes back shorter.
 */
const query: QueryFn = ({ prompt, options }) => (async function* () {
  const text = String(prompt);
  const props = (options.outputFormat as { schema?: { properties?: Record<string, unknown> } } | undefined)?.schema?.properties ?? {};
  if ("spec" in props) {
    // A long spec (as real ones are) unless it was sent back: the revision is short.
    const long = Array.from({ length: 40 }, (_, i) => `AC${i + 2}: add(${i}, 1) is ${i + 1}.`).join("\n\n");
    yield result({ spec: text.includes("Shorter, please") ? "## Problem\nadd() subtracts (revised)." : `## Problem\nadd() subtracts.\n\n## Acceptance criteria\nAC1: add(2, 3) is 5.\n\n${long}` }) as never;
  } else if ("plan" in props) yield result({ plan: "## Steps\n1. Use + in add().", checkCommand: "" }) as never;
  else if ("findings" in props) yield result({ summary: "Matches the plan.", findings: [] }) as never;
  else {
    const ask = (tool: string, input: Record<string, unknown>) => options.canUseTool!(tool, input, { signal: options.abortController!.signal } as never);
    if (text.includes("[asks]")) {
      // As the SDK asks only for a command that leaves the sandbox: in it, Bash runs without asking.
      const run = await ask("Bash", { command: "touch built.txt", dangerouslyDisableSandbox: true });
      if (run?.behavior === "allow") fs.writeFileSync(path.join(options.cwd!, "built.txt"), "");
      const answer = await ask("AskUserQuestion", { questions: [{ question: "Which operator?", header: "Operator", multiSelect: false, options: [{ label: "+", description: "add" }, { label: "-", description: "subtract" }] },
        { question: "Which files?", header: "Files", multiSelect: true, options: [{ label: "math.js", description: "" }, { label: "README.md", description: "" }, { label: "package.json", description: "" }] }] });
      fs.writeFileSync(path.join(options.cwd!, "answer.json"), JSON.stringify(answer));
    }
    if (text.includes("[also]")) fs.writeFileSync(path.join(options.cwd!, "sub.js"), "export const sub = (a, b) => a - b;\n");
    else fs.writeFileSync(path.join(options.cwd!, "math.js"), "export const add = (a, b) => a + b;\n");
    yield result(undefined) as never;
  }
})();

const ISSUE = {
  number: 5, title: "Fix: add() subtracts", url: "https://github.com/octo/demo/issues/5", author: { login: "ana" }, labels: [],
  body: "### What happens\n\nadd(2, 3) returns -1.\n\n### What should happen\n\nadd(2, 3) returns 5.\n\n### Steps to reproduce\n\n_No response_\n\n### How often\n\nAlways\n\n### Error output\n\n```text\nTypeError: add is broken\n```\n\n### Constraints\n\n```\nKeep the signature.\n```",
  comments: [{ author: { login: "octo" }, authorAssociation: "OWNER", body: "Keep the signature." }],
};

const gh: Gh = async (args) => {
  fs.appendFileSync(path.join(dir, "gh-calls.jsonl"), `${JSON.stringify(args)}\n`);
  const [cmd, sub] = args;
  if (cmd === "issue" && sub === "list") return JSON.stringify([ISSUE]);
  if (cmd === "issue" && sub === "view") return JSON.stringify(ISSUE);
  if (cmd === "pr" && sub === "create") return "https://github.com/octo/demo/pull/1\n";
  if (cmd === "pr" && sub === "view") return "OPEN\n";
  return ""; // comments, labels
};

const realSdk = process.env.E2E_MODEL === "1";
if (realSdk) {
  // The SDK's CLI reads these from the environment: the fake model, a key it accepts, and a config folder of its own
  // (no login, settings or sessions from your ~/.claude).
  const model = await startFakeModel();
  Object.assign(process.env, { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "sk-fake", CLAUDE_CONFIG_DIR: path.join(dir, "claude") });
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
}
const { token } = await startServer({
  env: { ...process.env, DATA_DIR: path.join(dir, "data"), REPO_ROOTS: path.join(dir, "repos"), PORT: process.env.E2E_PORT, PR_POLL_MIN: "60" },
  query: realSdk ? sdkQuery : query,
  gh,
  ...(!realSdk && { runCheck: async () => ({ exitCode: 0, output: "ok", timedOut: false, durationMs: 1 }) }),
});
fs.writeFileSync(path.join(dir, "token"), token!);
