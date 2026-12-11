import { DatabaseSync } from "node:sqlite";
import { legacyChoice, type PhaseModels } from "./models.ts";
import type { StatusInfo } from "./statuses.ts";

/** Names from the status registry (core and features): see statuses.ts. */
export type Status = string;
/** The kind of a conversation item: the core's (user, assistant, thinking, tool, tool_result, request, result, error) or a feature's. */
export type ItemKind = string;
/** A ticket's current phase: build (the core's) or a feature's (spec, plan). */
export type Phase = string;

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
  costUsd: number;
  /** Cost of the ticket's earlier sessions: the SDK reports cost per session, and the build starts a new one. */
  priorCostUsd: number;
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

export type TicketPatch = Partial<Pick<Ticket, "status" | "phase" | "sessionId" | "costUsd" | "priorCostUsd">>;
export type Store = ReturnType<typeof openStore>;

const PATCH_COLUMNS = { status: "status", phase: "phase", sessionId: "session_id", costUsd: "cost_usd", priorCostUsd: "prior_cost_usd" } as const;

/**
 * The core's schema changes, in order, from before features had their own (step 06f). Never edit one that has
 * shipped. PRAGMA user_version records how many have run, like Flyway's history table. Some columns here belong
 * to a feature now (check_command: checks; base_branch, pr_url: ship): only that feature reads or writes them.
 * A feature's new tables go in its own migrations (Feature.migrations), tracked in feature_migrations.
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

/** The phases the lab has, for tickets from before a phase existed (see knowPhases). */
type KnownPhase = { name: string; modelFallback?: string };

export function openStore(file: string) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  migrate(db);
  db.exec("CREATE TABLE IF NOT EXISTS feature_migrations (feature TEXT PRIMARY KEY, version INTEGER NOT NULL)");
  let phases: KnownPhase[] = [];

  /**
   * A ticket's model per phase. Older tickets lack a phase that came later: it gets its fallback phase's choice
   * (the review: the plan's). Tickets from before tiers ran one model everywhere (legacyModel).
   */
  function modelsOf(r: any): PhaseModels {
    const stored: PhaseModels = r.models ? JSON.parse(r.models) : {};
    const legacy = legacyChoice(r.model);
    const out: PhaseModels = { ...stored };
    for (const p of phases) out[p.name] ??= stored[p.modelFallback ?? ""] ?? (r.models ? undefined : legacy)!;
    return out;
  }

  const toTicket = (r: any): Ticket => ({
    id: r.id,
    repo: r.repo ?? "",
    title: r.title,
    prompt: r.prompt,
    models: modelsOf(r),
    status: r.status,
    phase: r.phase,
    branch: r.branch,
    worktree: r.worktree,
    sessionId: r.session_id,
    costUsd: r.cost_usd,
    priorCostUsd: r.prior_cost_usd,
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
    /** For features: their own tables and columns. */
    db,

    /** The phases the lab runs (the runner tells the store once it knows its features). */
    knowPhases(known: KnownPhase[]): void {
      phases = known;
    },

    /** A feature's own schema changes, run once each, in order. */
    migrateFeature(feature: string, steps: string[]): void {
      const done = (db.prepare("SELECT version FROM feature_migrations WHERE feature = ?").get(feature) as { version: number } | undefined)?.version ?? 0;
      for (let v = done; v < steps.length; v++) {
        db.exec("BEGIN");
        try {
          db.exec(steps[v]);
          db.prepare("INSERT INTO feature_migrations VALUES (?, ?) ON CONFLICT(feature) DO UPDATE SET version = excluded.version").run(feature, v + 1);
          db.exec("COMMIT");
        } catch (err) {
          db.exec("ROLLBACK");
          throw err;
        }
      }
    },

    createTicket(t: Ticket): void {
      db.prepare(
        `INSERT INTO tickets (id, repo, title, prompt, model, models, status, phase, branch, worktree, session_id, cost_usd, prior_cost_usd, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        t.id, t.repo, t.title, t.prompt, (t.models.build ?? Object.values(t.models)[0])?.model ?? "", JSON.stringify(t.models), t.status, t.phase, t.branch, t.worktree, t.sessionId,
        t.costUsd, t.priorCostUsd, t.createdAt,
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

    /** Each status the ticket passed through, oldest first (tickets from before step 06: from then on). */
    listStatusLog(ticketId: string): { status: Status; ts: number }[] {
      return db.prepare(`SELECT status, ts FROM status_log WHERE ticket_id = ? ORDER BY ts, rowid`).all(ticketId) as { status: Status; ts: number }[];
    },

    /** Insert, or replace text/meta of an existing item with the same id (used when a request gets answered). */
    saveItem(item: Item): void {
      db.prepare(
        `INSERT INTO items (id, ticket_id, kind, text, meta, ts) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET text = excluded.text, meta = excluded.meta`,
      ).run(item.id, item.ticketId, item.kind, item.text, JSON.stringify(item.meta), item.ts);
    },

    listItems(ticketId: string): Item[] {
      return db.prepare(`SELECT * FROM items WHERE ticket_id = ? ORDER BY seq`).all(ticketId).map(toItem);
    },

    /** Tickets from before step 04b don't know their repo: `find` works it out from the worktree. */
    fillRepos(find: (worktree: string) => string | null): void {
      for (const r of db.prepare(`SELECT id, worktree FROM tickets WHERE repo IS NULL`).all() as { id: string; worktree: string }[]) {
        db.prepare(`UPDATE tickets SET repo = ? WHERE id = ?`).run(find(r.worktree), r.id);
      }
    },

    /**
     * After a restart nothing is running any more: mark unfinished tickets and their open requests as stale.
     * Resting statuses (waiting for you, nothing runs) stay.
     */
    markInterrupted(statuses: Record<string, StatusInfo>): number {
      db.exec(`UPDATE items SET meta = json_set(meta, '$.state', 'expired')
               WHERE kind = 'request' AND json_extract(meta, '$.state') = 'pending'`);
      // Each status the restart cut off becomes its afterRestart (statuses.ts): a run was going, or a push.
      let changed = 0;
      for (const [from, info] of Object.entries(statuses)) {
        if (!info.afterRestart) continue;
        db.prepare(`INSERT INTO status_log SELECT id, ?, ? FROM tickets WHERE status = ?`).run(info.afterRestart, Date.now(), from);
        changed += Number(db.prepare(`UPDATE tickets SET status = ? WHERE status = ?`).run(info.afterRestart, from).changes);
      }
      return changed;
    },
  };
}
