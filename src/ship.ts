import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { EventEmitter } from "node:events";
import { promisify } from "node:util";
import { artifactDir, labGit } from "./artifacts.ts";
import { parseGitHub } from "./repos.ts";
import type { Item, Status, Store, Ticket } from "./store.ts";

/**
 * Step 05: a finished ticket leaves the lab. A repo whose origin is on GitHub gets a pull request, opened on its own
 * once the review passes; a merged or closed PR removes the worktree. Any other repo gets a local merge, on your
 * button only: it changes your own checkout, and nothing after it would catch a mistake.
 */

/** Runs gh; tests pass a fake. */
export type Gh = (args: string[], cwd: string) => Promise<string>;
const execFileAsync = promisify(execFile);
export const gh: Gh = async (args, cwd) => (await execFileAsync("gh", args, { cwd, timeout: 2 * 60_000 })).stdout;

export interface ShipDeps {
  store: Store;
  events: EventEmitter;
  addItem: (ticketId: string, item: Pick<Item, "kind" | "text" | "meta">) => unknown;
  gh: Gh;
  /** The ticket's change without the audit trail (reviewDiff): empty means there's nothing to ship. */
  diff: (t: Ticket) => string;
}

const message = (e: unknown) => String((e as { stderr?: string }).stderr || (e instanceof Error ? e.message : e)).trim();

/** owner/name when the repo's origin is on GitHub. The configured URL, not one rewritten by insteadOf. */
export function githubOrigin(repo: string): { owner: string; name: string } | null {
  try {
    return parseGitHub(execFileSync("git", ["config", "--get", "remote.origin.url"], { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim());
  } catch {
    return null; // no origin
  }
}

/** The branch name behind `ref` at ticket creation: HEAD's branch (null if detached), or a clone's default branch. */
export function branchOf(repo: string, ref: string): string | null {
  try {
    const name = execFileSync("git", ["symbolic-ref", "--quiet", "--short", ref], { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim();
    return ref === "HEAD" ? name : name.replace(/^origin\//, "");
  } catch {
    return null;
  }
}

export function createShipper(deps: ShipDeps) {
  const { store, events, addItem } = deps;
  const setStatus = (id: string, status: Status, prUrl?: string) => events.emit("ticket", store.updateTicket(id, { status, ...(prUrl && { prUrl }) }));

  /** The agent's work goes into one commit on the ticket's branch (it may have committed some itself). */
  function commitWork(t: Ticket): void {
    const git = labGit(t.worktree);
    git("add", "-A");
    if (!git("diff", "--cached", "--name-only").trim()) return;
    git("commit", "--no-verify", "-m", `${t.title}\n\nWritten by agents in agentic-sdlc-lab (ticket ${t.id}). Spec, plan, checks and review: ${artifactDir(t)}/`);
  }

  function prBody(t: Ticket): string {
    const request = t.prompt.length > 4000 ? `${t.prompt.slice(0, 4000)}\n\n[cut]` : t.prompt;
    return `${request}\n\n---\nOpened by agentic-sdlc-lab, ticket \`${t.id}\`. The spec, plan, checks and review are in \`${artifactDir(t)}/\` on this branch.`;
  }

  /** Commit, push (never forced), open the PR the first time. Fails into ship_failed with git's or gh's message. */
  async function pushToGitHub(t: Ticket): Promise<void> {
    try {
      commitWork(t);
      // A non-fast-forward (someone changed the PR branch on GitHub) fails here and says so: nothing is overwritten.
      labGit(t.worktree)("push", "--no-verify", "--set-upstream", "origin", `${t.branch}:${t.branch}`);
      let url = t.prUrl;
      if (url) addItem(t.id, { kind: "ship", text: "Pushed the new commits to the pull request.", meta: { url } });
      else {
        const base = t.baseBranch ? ["--base", t.baseBranch] : []; // none known: GitHub's default branch
        const out = await deps.gh(["pr", "create", "--head", t.branch, ...base, "--title", t.title, "--body", prBody(t)], t.worktree);
        url = out.trim().split("\n").pop()!;
        addItem(t.id, { kind: "ship", text: "Opened a pull request.", meta: { url } });
      }
      setStatus(t.id, "pr_open", url);
    } catch (e) {
      addItem(t.id, { kind: "error", text: `Could not ship: ${message(e)}`, meta: {} });
      setStatus(t.id, "ship_failed");
    }
  }

  /** Into the branch the ticket started from, in your checkout: only when that checkout is clean and on that branch. */
  function mergeLocally(t: Ticket): void {
    const git = labGit(t.repo);
    let current: string;
    try {
      current = git("symbolic-ref", "--quiet", "--short", "HEAD").trim();
    } catch {
      throw new Error(`${t.repo} has no branch checked out (a detached HEAD)`);
    }
    if (!t.baseBranch) throw new Error("The ticket doesn't know which branch it started from: merge its branch yourself");
    if (current !== t.baseBranch) throw new Error(`${t.repo} is on ${current}: check out ${t.baseBranch}, which the ticket started from`);
    for (const f of ["MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD"])
      if (fs.existsSync(path.resolve(t.repo, git("rev-parse", "--git-path", f).trim())))
        throw new Error(`${t.repo} is in the middle of a merge, rebase or cherry-pick`);
    if (git("status", "--porcelain", "--untracked-files=no").trim()) throw new Error(`${t.repo} has uncommitted changes: commit or stash them first`);
    commitWork(t);
    try {
      git("merge", "--no-ff", "--no-edit", "-m", `Merge ${t.branch}: ${t.title}`, t.branch);
    } catch (e) {
      try {
        git("merge", "--abort"); // your checkout goes back to how it was
      } catch {}
      throw new Error(`The merge stopped (${message(e).split("\n")[0]}); your checkout is as it was. Merge ${t.branch} yourself.`);
    }
    removeWorktree(t);
    addItem(t.id, { kind: "ship", text: `Merged into ${current}.`, meta: { into: current } });
    setStatus(t.id, "merged");
  }

  /** The branch stays: it holds the work and its audit trail. */
  function removeWorktree(t: Ticket): void {
    if (fs.existsSync(t.worktree)) labGit(t.repo)("worktree", "remove", "--force", t.worktree);
  }

  return {
    /**
     * The runner calls this right after a ticket is done and recorded. GitHub repos with a change ship on their own;
     * shipping is set before returning, so nothing else can start on the ticket in between.
     */
    afterDone(id: string): void {
      const t = store.getTicket(id);
      if (t?.status !== "done" || !githubOrigin(t.repo) || !deps.diff(t).trim()) return;
      setStatus(id, "shipping");
      void pushToGitHub(t);
    },

    /** The Ship button: a PR (or a retry) for GitHub repos, a local merge otherwise. Throws a message for the user. */
    async ship(id: string): Promise<void> {
      const t = store.getTicket(id)!;
      if (!["done", "ship_failed"].includes(t.status)) throw new Error(`A ${t.status} ticket can't ship`);
      if (!deps.diff(t).trim()) throw new Error("The ticket changed nothing: there's nothing to ship");
      if (!githubOrigin(t.repo)) return mergeLocally(t);
      setStatus(id, "shipping");
      await pushToGitHub(t);
    },

    /** Open PRs merged or closed on GitHub: remove their worktrees. */
    async poll(): Promise<void> {
      for (const t of store.listTickets().filter((x) => x.status === "pr_open" && x.prUrl)) {
        let state: string;
        try {
          state = (await deps.gh(["pr", "view", t.prUrl!, "--json", "state", "--jq", ".state"], t.repo)).trim();
        } catch {
          continue; // offline or gh logged out: try again next time
        }
        if (state !== "MERGED" && state !== "CLOSED") continue;
        if (store.getTicket(t.id)?.status !== "pr_open") continue; // a follow-up started while gh answered: its worktree is in use
        try {
          removeWorktree(t);
        } catch (e) {
          addItem(t.id, { kind: "error", text: `Could not remove the worktree: ${message(e)}`, meta: {} });
          continue;
        }
        addItem(t.id, { kind: "ship", text: state === "MERGED" ? "The pull request was merged; the worktree is removed." : "The pull request was closed without merging; the worktree is removed (the branch stays).", meta: { url: t.prUrl } });
        setStatus(t.id, state === "MERGED" ? "merged" : "pr_closed");
      }
    },
  };
}
