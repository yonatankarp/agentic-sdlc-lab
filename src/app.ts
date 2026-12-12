import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { HttpError, router, send } from "./core/http.ts";
import { createLab, type QueryFn } from "./core/runner.ts";
import { openStore, type Ticket } from "./core/store.ts";
import { eventStream } from "./core/web/events.ts";
import { requests } from "./core/web/requests.ts";
import { settings } from "./core/web/settings.ts";
import { staticFiles } from "./core/web/static.ts";
import { ARTIFACTS_ROOT } from "./features/artifacts/artifacts.ts";
import { artifacts } from "./features/artifacts/index.ts";
import { checks } from "./features/checks/index.ts";
import { createCheckRunner, type RunCheck } from "./features/checks/sandbox.ts";
import { TEST_PATTERNS } from "./features/checks/tests.ts";
import { debug } from "./features/debug/index.ts";
import { context } from "./features/context/index.ts";
import { gates } from "./features/gates/index.ts";
import { issues } from "./features/issues/index.ts";
import { review } from "./features/review/index.ts";
import { shipping } from "./features/ship/index.ts";
import { ticketForms } from "./features/tickets/feature.ts";
import { tickets } from "./features/tickets/index.ts";
import { repoPicker } from "./features/tickets/repo-routes.ts";
import { baseRef, listRepos, repoRoots, resolveRepo, type RepoSettings } from "./features/tickets/repos.ts";
import { hasApiToken, isAllowedRequest, loadOrCreateTokenHash } from "./core/web/guard.ts";
import type { Gh } from "./core/git.ts";
import { assertGitRepo, baseCommit, reviewDiff } from "./core/worktree.ts";

export interface AppDeps {
  env: NodeJS.ProcessEnv;
  /** The agent: the SDK's query, or a fake (the end-to-end tests). */
  query: QueryFn;
  gh: Gh;
  /** The checks' runner; none: the sandbox (fails closed). */
  runCheck?: RunCheck;
}

/**
 * The composition root: settings from the environment, the parts wired together, the features' routes, listen.
 * src/server.ts starts it with the real agent and gh; the end-to-end tests with fakes. Resolves once listening.
 */
export async function startServer({ env, query, gh, runCheck }: AppDeps) {
  const PORT = Number(env.PORT ?? 3457);

  // TARGET_REPO is optional: it's added to the repos you can pick, and the form starts on it.
  let targetRepo: string | null = null;
  if (env.TARGET_REPO) {
    try {
      targetRepo = fs.realpathSync(env.TARGET_REPO);
      assertGitRepo(targetRepo);
    } catch (e) {
      throw new Error(`TARGET_REPO: ${(e as NodeJS.ErrnoException).code === "ENOENT" ? `there is no folder ${env.TARGET_REPO}` : (e as Error).message}`);
    }
  }
  const dataDir = env.DATA_DIR ?? path.join(os.homedir(), ".agentic-sdlc-lab");
  const repos: RepoSettings = { roots: repoRoots(env.REPO_ROOTS), clones: path.join(dataDir, "repos"), extra: targetRepo ? [targetRepo] : [] };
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
  const events = new EventEmitter();
  // Hosts a check, and the agent's sandboxed Bash, may reach: none unless you list them.
  const allowedDomains = (env.VERIFY_ALLOWED_DOMAINS ?? "").split(",").map((d) => d.trim()).filter(Boolean);
  const maxParallel = Number(env.MAX_PARALLEL ?? 3);
  if (!Number.isInteger(maxParallel) || maxParallel < 1) throw new Error(`MAX_PARALLEL must be a whole number of 1 or more, not "${env.MAX_PARALLEL}"`);
  /** A ticket's change since it started, without the audit trail: what the reviewer reads, ships and the diff view shows. */
  const changeOf = (t: Ticket) => reviewDiff(t.repo, t.worktree, baseRef(t.repo, repos), undefined, [ARTIFACTS_ROOT]);

  // The features, in order: hooks and the after-build steps run in this order (checks before review; the audit
  // commit before ship), and the first permission rule that answers wins.
  const lab = createLab({
    store,
    events,
    query,
    maxTurns: Number(env.MAX_TURNS ?? 30),
    maxBudgetUsd: Number(env.MAX_BUDGET_USD ?? 1),
    maxParallel,
    env, // TIER_<PHASE>, MODEL_STRONG/BALANCED/FAST; a typo stops the server here
    features: [
      // The repo's CLAUDE.md and skills, read at the commit the ticket started from.
      context({ baseOf: (t) => baseCommit(t.repo, t.worktree, baseRef(t.repo, repos)), dir: path.join(dataDir, "context") }),
      gates(),
      checks({
        // Fails closed: no sandbox for this OS (or its dependencies missing) and the server doesn't start.
        runCheck: runCheck ?? await createCheckRunner({
          dataDir,
          allowedDomains,
          timeoutMs: Number(env.CHECK_TIMEOUT_MIN ?? 15) * 60_000,
        }),
        maxFixRounds: Number(env.MAX_FIX_ROUNDS ?? 3),
        lastRoundModel: "plan", // the last fix round runs on the model that wrote the plan
        testPatterns: env.TEST_PATTERNS ? env.TEST_PATTERNS.split(",").map((p) => new RegExp(p.trim())) : TEST_PATTERNS,
        agentSandbox: { allowedDomains, env, home: os.homedir() },
      }),
      review({ maxRounds: Number(env.MAX_REVIEW_ROUNDS ?? 2), diff: changeOf }),
      artifacts(),
      shipping({ gh, diff: changeOf, pollMin: Number(env.PR_POLL_MIN ?? 3) }),
      // The intent forms, for other features (issues fills one in from an issue form).
      ticketForms(repos),
      // Tickets from GitHub issues you pick; only for the repos the lab offers.
      issues({ gh, allowed: (repo) => { try { return !!resolveRepo(repo, repos); } catch { return false; } } }),
      debug(),
    ],
  });
  const interrupted = store.markInterrupted(lab.statuses);

  // The routes: the core's, the lab's front door (tickets, repos), then the features'. The first match wins.
  const groups = [staticFiles(), eventStream(events), settings(lab.core.models, lab.statuses), repoPicker(repos, targetRepo), tickets({ lab, repos, worktreeRoot }), requests(lab)];
  const route = router([...groups.flatMap((g) => g.routes), ...lab.routes()]);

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

  await new Promise<void>((resolve) => server.listen(PORT, "127.0.0.1", resolve));
  lab.start();
  if (newToken) {
    // After #, which browsers never send to a server. Printed once: only its hash is on disk.
    const link = `http://localhost:${PORT}/#token=${newToken}`;
    console.log(`Agentic SDLC lab: open this link once, your browser keeps the token:`);
    console.log(`  ${link}`);
    // execFile passes the link as one argument, no shell (on macOS and Linux): nothing in it is parsed as shell syntax.
    // Each OS's own "open with the default app". On Windows, start is a cmd builtin ("" is the window title);
    // cmd re-parses its arguments, which is safe here: the link is localhost plus a base64url token.
    const [opener, ...args] = ({ darwin: ["open"], win32: ["cmd", "/c", "start", '""'] } as Record<string, string[]>)[process.platform] ?? ["xdg-open"];
    if (env.OPEN_BROWSER === "1") execFile(opener, [...args, link], (err) => err && console.error(`Could not open the browser: ${err.message}`));
  } else {
    console.log(`Agentic SDLC lab on http://localhost:${PORT} (lost the token? delete ${tokenFile} and restart)`);
  }
  console.log(`Repos: ${listRepos(repos).length} to choose from (in ${repos.roots.join(", ") || "no REPO_ROOTS folder"}, and GitHub clones)`);
  console.log(`Data: ${dataDir}${interrupted ? ` (${interrupted} unfinished ticket(s) marked interrupted)` : ""}`);
  return { server, lab, port: (server.address() as { port: number }).port, token: newToken };
}

