import { DatabaseSync } from "node:sqlite";
import { legacyModels, type PhaseModels } from "./models.ts";

export type Status =
  | "queued" | "running" | "needs_input" | "spec_review" | "plan_review" | "checking" | "checks_failed" | "reviewing" | "review_failed"
  | "done" | "failed" | "interrupted" | "cancelled"
  // Step 05: done → shipping → pr_open → merged | pr_closed (GitHub), or done → merged (a local merge).
  | "shipping" | "ship_failed" | "pr_open" | "merged" | "pr_closed";
export type ItemKind = "user" | "assistant" | "thinking" | "tool" | "request" | "spec" | "plan" | "check" | "review" | "result" | "error" | "ship"
  // Step 06, for the Debug tab only: what a tool returned, and one item per agent run (its setup, then its stats).
  | "tool_result" | "run";
/**
 * spec: read-only, ends in requirements (what and why) for review. plan: read-only, ends in an
 * implementation plan (how) for review. build: may change code, ends in done (after checks).
 */
export type Phase = "spec" | "plan" | "build";

export interface Ticket {
  id: string;
  /** The repository the ticket works on (its worktree branches from it). */
  repo: string;
  title: string;
  prompt: string;
  /** The tier, effort and model each phase runs with. */
  models: PhaseModels;
  status: Status;
  phase: Phase;
  branch: string;
  worktree: string;
  sessionId: string | null;
  /** Shell command that proves the work, agreed with the plan. null: not agreed yet; "": none. */
  checkCommand: string | null;
  costUsd: number;
  /** Cost of the ticket's earlier sessions: the SDK reports cost per session, and the build starts a new one. */
  priorCostUsd: number;
  /** The branch the ticket started from: its PR targets it, a local merge goes into it. null: a detached HEAD. */
  baseBranch: string | null;
  prUrl: string | null;
  createdAt: number;
}

export interface Item {
  id: string;
  ticketId: string;
  kind: ItemKind;
  text: string;
  meta: Record<string, unknown>;
  ts: number;
}

export type TicketPatch = Partial<Pick<Ticket, "status" | "phase" | "sessionId" | "checkCommand" | "costUsd" | "priorCostUsd" | "prUrl">>;
export type Store = ReturnType<typeof openStore>;

const PATCH_COLUMNS = { status: "status", phase: "phase", sessionId: "session_id", checkCommand: "check_command", costUsd: "cost_usd", priorCostUsd: "prior_cost_usd", prUrl: "pr_url" } as const;

/**
 * Schema changes, in order. Never edit one that has shipped: add a new one.
 * PRAGMA user_version records how many have run, like Flyway's history table.
 */
const MIGRATIONS = [
  // 1 (step 01). IF NOT EXISTS because step-01 databases have these tables but no recorded version.
  `CREATE TABLE IF NOT EXISTS tickets (
     id TEXT PRIMARY KEY,
     title TEXT NOT NULL,
     prompt TEXT NOT NULL,
     model TEXT NOT NULL,
     status TEXT NOT NULL,
     branch TEXT NOT NULL,
     worktree TEXT NOT NULL,
     session_id TEXT,
     cost_usd REAL NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE IF NOT EXISTS items (
     seq INTEGER PRIMARY KEY AUTOINCREMENT,
     id TEXT NOT NULL UNIQUE,
     ticket_id TEXT NOT NULL REFERENCES tickets(id),
     kind TEXT NOT NULL,
     text TEXT NOT NULL,
     meta TEXT NOT NULL DEFAULT '{}',
     ts INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS items_by_ticket ON items(ticket_id, seq);`,
  // 2 (step 02). Tickets from before the plan gate had no plan: they count as build phase.
  `ALTER TABLE tickets ADD COLUMN phase TEXT NOT NULL DEFAULT 'build';`,
  // 3 (step 03). Older tickets never agreed on checks: NULL.
  `ALTER TABLE tickets ADD COLUMN check_command TEXT;`,
  // 4 (step 03e). A tier, effort and model per phase, as JSON; NULL for older tickets, which used model throughout.
  `ALTER TABLE tickets ADD COLUMN models TEXT;
   ALTER TABLE tickets ADD COLUMN prior_cost_usd REAL NOT NULL DEFAULT 0;`,
  // 5 (step 04b). Each ticket has its repo. Older ones: NULL, filled in at startup from their worktree (fillRepos).
  `ALTER TABLE tickets ADD COLUMN repo TEXT;`,
  // 6 (step 05). Where a ticket ships to. Older tickets: no base branch known (a PR targets the default branch).
  `ALTER TABLE tickets ADD COLUMN base_branch TEXT;
   ALTER TABLE tickets ADD COLUMN pr_url TEXT;`,
  // 7 (step 06). Every status a ticket passed through, and when: the Debug tab's timeline.
  `CREATE TABLE status_log (ticket_id TEXT NOT NULL, status TEXT NOT NULL, ts INTEGER NOT NULL);
   CREATE INDEX status_log_ticket ON status_log (ticket_id, ts);`,
];

function migrate(db: DatabaseSync): void {
  const { user_version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}

/** Tickets from step 03e have no review choice: their plan's, the other strong-model reader. */
const withReview = (m: Omit<PhaseModels, "review"> & Partial<PhaseModels>): PhaseModels => ({ ...m, review: m.review ?? m.plan });

export function openStore(file: string) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  migrate(db);

  const toTicket = (r: any): Ticket => ({
    id: r.id,
    repo: r.repo ?? "",
    title: r.title,
    prompt: r.prompt,
    models: r.models ? withReview(JSON.parse(r.models)) : legacyModels(r.model),
    status: r.status,
    phase: r.phase,
    branch: r.branch,
    worktree: r.worktree,
    sessionId: r.session_id,
    checkCommand: r.check_command,
    costUsd: r.cost_usd,
    priorCostUsd: r.prior_cost_usd,
    baseBranch: r.base_branch ?? null,
    prUrl: r.pr_url ?? null,
    createdAt: r.created_at,
  });
  const toItem = (r: any): Item => ({
    id: r.id,
    ticketId: r.ticket_id,
    kind: r.kind,
    text: r.text,
    meta: JSON.parse(r.meta),
    ts: r.ts,
  });

  return {
    createTicket(t: Ticket): void {
      db.prepare(
        `INSERT INTO tickets (id, repo, title, prompt, model, models, status, phase, branch, worktree, session_id, check_command, cost_usd, prior_cost_usd, base_branch, pr_url, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        t.id, t.repo, t.title, t.prompt, t.models.build.model, JSON.stringify(t.models), t.status, t.phase, t.branch, t.worktree, t.sessionId,
        t.checkCommand, t.costUsd, t.priorCostUsd, t.baseBranch, t.prUrl, t.createdAt,
      ); // model: still filled, for the NOT NULL column from step 01
      db.prepare(`INSERT INTO status_log VALUES (?, ?, ?)`).run(t.id, t.status, t.createdAt);
    },

    getTicket(id: string): Ticket | undefined {
      const row = db.prepare(`SELECT * FROM tickets WHERE id = ?`).get(id);
      return row ? toTicket(row) : undefined;
    },

    listTickets(): Ticket[] {
      return db.prepare(`SELECT * FROM tickets ORDER BY created_at DESC`).all().map(toTicket);
    },

    updateTicket(id: string, patch: TicketPatch): Ticket {
      const keys = Object.keys(patch) as (keyof TicketPatch)[];
      if (patch.status && patch.status !== this.getTicket(id)?.status) db.prepare(`INSERT INTO status_log VALUES (?, ?, ?)`).run(id, patch.status, Date.now());
      if (keys.length) {
        const set = keys.map((k) => `${PATCH_COLUMNS[k]} = ?`).join(", ");
        db.prepare(`UPDATE tickets SET ${set} WHERE id = ?`).run(...keys.map((k) => patch[k] ?? null), id);
      }
      const t = this.getTicket(id);
      if (!t) throw new Error(`Unknown ticket ${id}`);
      return t;
    },

    /** Insert, or replace text/meta of an existing item with the same id (used when a request gets answered). */
    /** Each status the ticket passed through, oldest first (tickets from before step 06: from then on). */
    listStatusLog(ticketId: string): { status: Status; ts: number }[] {
      return db.prepare(`SELECT status, ts FROM status_log WHERE ticket_id = ? ORDER BY ts, rowid`).all(ticketId) as { status: Status; ts: number }[];
    },

    saveItem(item: Item): void {
      db.prepare(
        `INSERT INTO items (id, ticket_id, kind, text, meta, ts) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET text = excluded.text, meta = excluded.meta`,
      ).run(item.id, item.ticketId, item.kind, item.text, JSON.stringify(item.meta), item.ts);
    },

    listItems(ticketId: string): Item[] {
      return db.prepare(`SELECT * FROM items WHERE ticket_id = ? ORDER BY seq`).all(ticketId).map(toItem);
    },

    /**
     * After a restart nothing is running any more: mark unfinished tickets and their open requests as stale.
     * spec_review, plan_review, checks_failed and review_failed are resting states (nothing runs while they wait for you), so they stay.
     */
    /** Tickets from before step 04b don't know their repo: `find` works it out from the worktree. */
    fillRepos(find: (worktree: string) => string | null): void {
      for (const r of db.prepare(`SELECT id, worktree FROM tickets WHERE repo IS NULL`).all() as { id: string; worktree: string }[]) {
        db.prepare(`UPDATE tickets SET repo = ? WHERE id = ?`).run(find(r.worktree), r.id);
      }
    },

    markInterrupted(): number {
      db.exec(`UPDATE items SET meta = json_set(meta, '$.state', 'expired')
               WHERE kind = 'request' AND json_extract(meta, '$.state') = 'pending'`);
      const now = Date.now();
      const stopped = `status IN ('queued', 'running', 'needs_input', 'checking', 'reviewing')`;
      db.prepare(`INSERT INTO status_log SELECT id, 'interrupted', ? FROM tickets WHERE ${stopped}`).run(now);
      const r = db.prepare(`UPDATE tickets SET status = 'interrupted' WHERE ${stopped}`).run();
      // A push or PR cut off: the work is done, so Ship can try again (no agent run needed).
      db.prepare(`INSERT INTO status_log SELECT id, 'ship_failed', ? FROM tickets WHERE status = 'shipping'`).run(now);
      const s = db.prepare(`UPDATE tickets SET status = 'ship_failed' WHERE status = 'shipping'`).run();
      return Number(r.changes) + Number(s.changes);
    },
  };
}
