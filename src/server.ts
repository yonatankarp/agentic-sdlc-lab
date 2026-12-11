import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { createRunner } from "./agent.ts";
import { recordArtifacts } from "./artifacts.ts";
import { createCheckRunner } from "./checks.ts";
import { hasApiToken, isAllowedRequest, loadOrCreateTokenHash } from "./guard.ts";
import { type Feature, HttpError, router, send } from "./http.ts";
import { modelSettings } from "./models.ts";
import { TEST_PATTERNS } from "./permissions.ts";
import { baseRef, listRepos, repoRoots, type RepoSettings } from "./repos.ts";
import { approvals } from "./routes/approvals.ts";
import { debug } from "./routes/debug.ts";
import { eventStream } from "./routes/events.ts";
import { repoPicker } from "./routes/repos.ts";
import { settings } from "./routes/settings.ts";
import { shipping } from "./routes/ship.ts";
import { staticFiles } from "./routes/static.ts";
import { tickets } from "./routes/tickets.ts";
import { createShipper, gh } from "./ship.ts";
import { openStore, type Ticket } from "./store.ts";
import { assertGitRepo, reviewDiff } from "./worktree.ts";

/** The composition root: settings from the environment, the parts wired together, the features' routes, listen. */
const PORT = Number(process.env.PORT ?? 3457);

// TARGET_REPO is optional: it's added to the repos you can pick, and the form starts on it.
let targetRepo: string | null = null;
if (process.env.TARGET_REPO) {
  try {
    targetRepo = fs.realpathSync(process.env.TARGET_REPO);
    assertGitRepo(targetRepo);
  } catch (e) {
    console.error(`TARGET_REPO: ${(e as NodeJS.ErrnoException).code === "ENOENT" ? `there is no folder ${process.env.TARGET_REPO}` : (e as Error).message}`);
    process.exit(1);
  }
}
const models = modelSettings(process.env); // TIER_SPEC/PLAN/BUILD, MODEL_STRONG/BALANCED/FAST; a typo stops the server here
const dataDir = process.env.DATA_DIR ?? path.join(os.homedir(), ".agentic-sdlc-lab");
const repos: RepoSettings = { roots: repoRoots(process.env.REPO_ROOTS), clones: path.join(dataDir, "repos"), extra: targetRepo ? [targetRepo] : [] };
const worktreeRoot = path.join(dataDir, "worktrees");
fs.mkdirSync(worktreeRoot, { recursive: true });
const tokenFile = path.join(dataDir, "token-hash");
const { hash: tokenHash, token: newToken } = loadOrCreateTokenHash(tokenFile);

const store = openStore(path.join(dataDir, "lab.db"));
// A worktree's .git file points into its repo's .git: the repo is the folder above that.
store.fillRepos((worktree) => {
  try {
    return path.dirname(path.resolve(worktree, execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: worktree, encoding: "utf8", stdio: "pipe" }).trim()));
  } catch {
    return targetRepo; // the worktree is gone: before this step every ticket was TARGET_REPO's
  }
});
const interrupted = store.markInterrupted();
const events = new EventEmitter();
/** A ticket's change since it started, without the audit trail: what the reviewer reads and the diff view shows. */
const changeOf = (t: Ticket) => reviewDiff(t.repo, t.worktree, baseRef(t.repo, repos));
const runner = createRunner({
  store,
  events,
  query,
  maxTurns: Number(process.env.MAX_TURNS ?? 30),
  maxBudgetUsd: Number(process.env.MAX_BUDGET_USD ?? 1),
  // Fails closed: no sandbox for this OS (or its dependencies missing) and the server doesn't start.
  runCheck: await createCheckRunner({
    dataDir,
    allowedDomains: (process.env.VERIFY_ALLOWED_DOMAINS ?? "").split(",").map((d) => d.trim()).filter(Boolean),
    timeoutMs: Number(process.env.CHECK_TIMEOUT_MIN ?? 15) * 60_000,
  }),
  maxFixRounds: Number(process.env.MAX_FIX_ROUNDS ?? 3),
  review: { maxRounds: Number(process.env.MAX_REVIEW_ROUNDS ?? 2), diff: changeOf },
  onDone: (id) => shipper.afterDone(id),
  testPatterns: process.env.TEST_PATTERNS ? process.env.TEST_PATTERNS.split(",").map((p) => new RegExp(p.trim())) : TEST_PATTERNS,
  recordArtifacts: (ticketId, milestone) => recordArtifacts(store, ticketId, milestone),
});

const shipper = createShipper({ store, events, addItem: runner.addItem, gh, diff: changeOf });
// Merged or closed PRs free their worktrees: now, then every few minutes.
const pollPrs = () => shipper.poll().catch((e) => console.error(`Checking pull requests: ${e.message}`));
void pollPrs();
setInterval(pollPrs, Number(process.env.PR_POLL_MIN ?? 3) * 60_000).unref();

// Each feature brings its routes (and, for some, fields of a ticket's detail). Order: the first match wins.
const shipFeature = shipping(store, shipper, changeOf);
const debugFeature = debug(store);
const features: Feature[] = [
  staticFiles(),
  eventStream(events),
  settings(models),
  repoPicker(repos, targetRepo),
  tickets({ store, runner, repos, models, worktreeRoot, details: [shipFeature, debugFeature].flatMap((f) => (f.detail ? [f.detail] : [])) }),
  approvals(store, runner),
  shipFeature,
  debugFeature,
];
const route = router(features.flatMap((f) => f.routes));

const server = http.createServer(async (req, res) => {
  if (!isAllowedRequest(req.headers, PORT)) return send(res, 403, { error: "Forbidden" });
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname.startsWith("/api/") && !hasApiToken(req.headers, url, tokenHash)) {
    return send(res, 401, { error: "Missing or wrong token: open the link the server printed on its first start" });
  }
  try {
    await route(req, res);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    if (!res.headersSent) send(res, status, { error: err instanceof Error ? err.message : String(err) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  if (newToken) {
    // After #, which browsers never send to a server. Printed once: only its hash is on disk.
    const link = `http://localhost:${PORT}/#token=${newToken}`;
    console.log(`Agentic SDLC lab: open this link once, your browser keeps the token:`);
    console.log(`  ${link}`);
    // execFile passes the link as one argument, no shell (on macOS and Linux): nothing in it is parsed as shell syntax.
    // Each OS's own "open with the default app". On Windows, start is a cmd builtin ("" is the window title);
    // cmd re-parses its arguments, which is safe here: the link is localhost plus a base64url token.
    const [opener, ...args] = ({ darwin: ["open"], win32: ["cmd", "/c", "start", '""'] } as Record<string, string[]>)[process.platform] ?? ["xdg-open"];
    if (process.env.OPEN_BROWSER === "1") execFile(opener, [...args, link], (err) => err && console.error(`Could not open the browser: ${err.message}`));
  } else {
    console.log(`Agentic SDLC lab on http://localhost:${PORT} (lost the token? delete ${tokenFile} and restart)`);
  }
  console.log(`Repos: ${listRepos(repos).length} to choose from (in ${repos.roots.join(", ") || "no REPO_ROOTS folder"}, and GitHub clones)`);
  console.log(`Data: ${dataDir}${interrupted ? ` (${interrupted} unfinished ticket(s) marked interrupted)` : ""}`);
});
