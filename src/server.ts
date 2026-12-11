import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { createRunner, type Answer } from "./agent.ts";
import { recordArtifacts } from "./artifacts.ts";
import { loadForms, renderAnswers } from "./intent.ts";
import { createCheckRunner } from "./checks.ts";
import { planPrompt, specPrompt } from "./phases.ts";
import { hasApiToken, isAllowedRequest, loadOrCreateTokenHash } from "./guard.ts";
import { EFFORTS, modelSettings, ticketModels, TIERS } from "./models.ts";
import { openStore, type Ticket } from "./store.ts";
import { TEST_PATTERNS } from "./permissions.ts";
import { baseRef, cloneGitHub, fetchClone, listRepos, repoRoots, resolveRepo, type RepoSettings } from "./repos.ts";
import { assertGitRepo, createWorktree, reviewDiff } from "./worktree.ts";
import { branchOf, createShipper, gh, githubOrigin } from "./ship.ts";

const PORT = Number(process.env.PORT ?? 3457);
// Statuses that accept a follow-up message (checks_failed: "here's a hint, try again").
// pr_open: a follow-up's commits go to the same PR. merged and pr_closed have no worktree any more.
const FINISHED = ["done", "failed", "interrupted", "cancelled", "checks_failed", "review_failed", "ship_failed", "pr_open"];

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

const PUBLIC = path.join(import.meta.dirname, "..", "public");
const STATIC: Record<string, [file: string, type: string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  // Markdown for the drawer (step 06): marked turns it into HTML, DOMPurify keeps only what app.js allows.
  "/vendor/marked.js": ["../node_modules/marked/lib/marked.umd.js", "text/javascript; charset=utf-8"],
  "/vendor/purify.js": ["../node_modules/dompurify/dist/purify.js", "text/javascript; charset=utf-8"],
};
// Defense in depth: even if agent text slipped into the DOM as HTML, inline scripts would not run.
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1_000_000) throw new HttpError(413, "Body too large");
  }
  try {
    const body = JSON.parse(raw || "{}");
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  throw new HttpError(400, "Body must be a JSON object");
}

function text(value: unknown, field: string, max: number, required = true): string {
  const s = typeof value === "string" ? value.trim() : "";
  if (required && !s) throw new HttpError(400, `${field} is required`);
  if (s.length > max) throw new HttpError(400, `${field} is longer than ${max} characters`);
  return s;
}

/** A repo the request names, if the lab may use it (see repos.ts); a 400 saying why otherwise. */
function repoOr400(input: unknown): string {
  try {
    return resolveRepo(input, repos);
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
}

function ticketOr404(id: string): Ticket {
  const t = store.getTicket(id);
  if (!t) throw new HttpError(404, "No such ticket");
  return t;
}

function streamEvents(req: http.IncomingMessage, res: http.ServerResponse): void {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  const forward = (name: string) => (data: unknown) => res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  const listeners = { ticket: forward("ticket"), item: forward("item"), delta: forward("delta") };
  for (const [name, fn] of Object.entries(listeners)) events.on(name, fn);
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 25_000);
  req.on("close", () => {
    clearInterval(heartbeat);
    for (const [name, fn] of Object.entries(listeners)) events.off(name, fn);
  });
}

async function route(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const p = url.pathname;
  const m = (re: RegExp) => p.match(re);
  let match: RegExpMatchArray | null;

  if (req.method === "GET" && STATIC[p]) {
    const [file, type] = STATIC[p];
    res.writeHead(200, { "Content-Type": type, "Content-Security-Policy": CSP });
    res.end(fs.readFileSync(path.join(PUBLIC, file)));
    return;
  }
  if (req.method === "GET" && p === "/api/events") return streamEvents(req, res);
  if (req.method === "GET" && p === "/api/models") return send(res, 200, { tiers: TIERS, efforts: EFFORTS, defaults: models.defaults });
  if (req.method === "GET" && p === "/api/repos") return send(res, 200, { repos: listRepos(repos), selected: targetRepo, roots: repos.roots });
  if (req.method === "POST" && p === "/api/repos") {
    const github = text((await readJson(req)).github, "github", 300);
    try {
      const dir = await cloneGitHub(github, repos);
      return send(res, 201, listRepos(repos).find((r) => r.path === dir));
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
  }
  if (req.method === "GET" && p === "/api/intent-forms") return send(res, 200, loadForms(repoOr400(url.searchParams.get("repo"))));
  if (req.method === "GET" && p === "/api/tickets") return send(res, 200, { tickets: store.listTickets() });
  if (req.method === "GET" && (match = m(/^\/api\/tickets\/([\w-]+)$/))) {
    const ticket = ticketOr404(match[1]);
    // github: Ship opens a PR (else it merges locally).
    return send(res, 200, { ticket, items: store.listItems(ticket.id), github: !!githubOrigin(ticket.repo), timeline: store.listStatusLog(ticket.id) });
  }
  if (req.method === "GET" && (match = m(/^\/api\/tickets\/([\w-]+)\/diff$/))) {
    const ticket = ticketOr404(match[1]);
    if (!fs.existsSync(ticket.worktree)) throw new HttpError(410, ticket.prUrl ? `The worktree is removed: see ${ticket.prUrl}` : "The worktree is removed");
    return send(res, 200, { diff: changeOf(ticket) });
  }
  if (req.method === "POST" && (match = m(/^\/api\/tickets\/([\w-]+)\/ship$/))) {
    const ticket = ticketOr404(match[1]);
    try {
      await shipper.ship(ticket.id);
    } catch (e) {
      throw new HttpError(409, (e as Error).message);
    }
    return send(res, 200, store.getTicket(ticket.id));
  }

  if (req.method === "POST" && p === "/api/tickets") {
    const body = await readJson(req);
    const repo = repoOr400(body.repo);
    // A filled-in intent form (checked against the form, written as Markdown), or free text ("Blank", curl).
    let prompt: string;
    let titlePrefix = "";
    if (body.form !== undefined) {
      const form = loadForms(repo).forms.find((f) => f.id === body.form);
      if (!form) throw new HttpError(400, `There is no intent form "${String(body.form)}"`);
      try {
        prompt = renderAnswers(form, body.answers as Record<string, unknown>);
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
      titlePrefix = form.title;
    } else prompt = text(body.prompt, "prompt", 20_000);
    const firstLine = prompt.split("\n").find((l) => l.trim() && !/^(#{1,6} |`{3,})/.test(l)) ?? prompt;
    const title = text(body.title, "title", 200, false) || (titlePrefix + firstLine.trim()).slice(0, 80);
    let chosen;
    try {
      chosen = ticketModels(body.models, models);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    const specFirst = body.specFirst !== false; // requirements first unless you untick it (small fixes)
    const id = `t-${Date.now().toString(36)}-${randomUUID().slice(0, 4)}`;
    try {
      fetchClone(repo, repos); // a GitHub clone: branch from what's on GitHub now
    } catch (e) {
      throw new HttpError(502, `Could not fetch ${repo} from GitHub: ${(e as Error).message}`);
    }
    const base = baseRef(repo, repos);
    const { branch, worktree } = createWorktree(repo, worktreeRoot, id, title, base);
    const ticket: Ticket = { id, repo, baseBranch: branchOf(repo, base), prUrl: null, title, prompt, models: chosen, status: "queued", phase: specFirst ? "spec" : "plan", branch, worktree, sessionId: null, checkCommand: null, costUsd: 0, priorCostUsd: 0, createdAt: Date.now() };
    store.createTicket(ticket);
    runner.addItem(id, { kind: "user", text: prompt, meta: {} });
    runner.record(id, "ticket created");
    runner.enqueue(id, specFirst ? specPrompt(prompt) : planPrompt(prompt), false);
    return send(res, 201, store.getTicket(id));
  }
  if (req.method === "POST" && (match = m(/^\/api\/tickets\/([\w-]+)\/messages$/))) {
    const ticket = ticketOr404(match[1]);
    if (!FINISHED.includes(ticket.status)) throw new HttpError(409, "The ticket is still running");
    const prompt = text((await readJson(req)).prompt, "prompt", 20_000);
    runner.addItem(ticket.id, { kind: "user", text: prompt, meta: {} });
    runner.enqueue(ticket.id, prompt, true);
    return send(res, 202, { ok: true });
  }
  if (req.method === "POST" && (match = m(/^\/api\/tickets\/([\w-]+)\/spec$/))) {
    const ticket = ticketOr404(match[1]);
    const body = await readJson(req);
    const approve = body.approve === true;
    const feedback = text(body.feedback, "feedback", 20_000, !approve); // sending a spec back needs a reason
    if (!runner.reviewSpec(ticket.id, approve, feedback)) throw new HttpError(409, "The ticket has no spec waiting for review");
    return send(res, 202, { ok: true });
  }
  if (req.method === "POST" && (match = m(/^\/api\/tickets\/([\w-]+)\/plan$/))) {
    const ticket = ticketOr404(match[1]);
    const body = await readJson(req);
    const approve = body.approve === true;
    const feedback = text(body.feedback, "feedback", 20_000, !approve); // sending a plan back needs a reason
    // As you edited it; "" = no checks; absent = the one the plan proposed.
    const checkCommand = body.checkCommand === undefined ? undefined : text(body.checkCommand, "checkCommand", 2_000, false);
    if (!runner.reviewPlan(ticket.id, approve, feedback, checkCommand)) throw new HttpError(409, "The ticket has no plan waiting for review");
    return send(res, 202, { ok: true });
  }
  if (req.method === "POST" && (match = m(/^\/api\/tickets\/([\w-]+)\/cancel$/))) {
    ticketOr404(match[1]);
    return send(res, runner.cancel(match[1]) ? 202 : 409, { ok: true });
  }
  if (req.method === "POST" && (match = m(/^\/api\/requests\/([\w-]+)$/))) {
    const body = await readJson(req);
    const answers = body.answers && typeof body.answers === "object" ? (body.answers as Record<string, string>) : undefined;
    const answer: Answer = { allow: body.allow === true, answers, message: text(body.message, "message", 2_000, false) };
    if (!runner.answer(match[1], answer)) throw new HttpError(404, "No pending request with that id");
    return send(res, 200, { ok: true });
  }
  throw new HttpError(404, "Not found");
}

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
