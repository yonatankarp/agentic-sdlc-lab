import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openStore } from "../src/store.ts";

test("a step-01 database is migrated in place: old tickets become build phase", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lab-store-")), "lab.db");
  // The schema exactly as step 01 created it, with no user_version.
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE tickets (id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL, model TEXT NOT NULL,
              status TEXT NOT NULL, branch TEXT NOT NULL, worktree TEXT NOT NULL, session_id TEXT,
              cost_usd REAL NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
            CREATE TABLE items (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, ticket_id TEXT NOT NULL,
              kind TEXT NOT NULL, text TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', ts INTEGER NOT NULL);
            INSERT INTO tickets VALUES ('old', 't', 'p', 'haiku', 'done', 'b', 'w', NULL, 0.5, 0);`);
  old.close();

  const store = openStore(file);
  assert.equal(store.getTicket("old")!.phase, "build");
  assert.equal(store.getTicket("old")!.costUsd, 0.5, "existing data is kept");
  assert.equal(store.getTicket("old")!.checkCommand, null, "no checks were ever agreed for it");
  assert.deepEqual(store.getTicket("old")!.models.build, { tier: "fast", effort: "high", model: "haiku" }, "its one model, for every phase");
  assert.equal(store.getTicket("old")!.priorCostUsd, 0);
  assert.equal(store.getTicket("old")!.repo, "", "its repo isn't known until the server fills it in");
  store.fillRepos((worktree) => (worktree === "w" ? "/repos/r" : null));
  assert.equal(store.getTicket("old")!.repo, "/repos/r", "found from its worktree");
  assert.equal(store.getTicket("old")!.baseBranch, null, "unknown: its PR targets GitHub's default branch");
  assert.equal(store.getTicket("old")!.prUrl, null);
  store.updateTicket("old", { status: "running" });
  store.updateTicket("old", { status: "running" }); // no change: not logged twice
  store.markInterrupted();
  assert.deepEqual(store.listStatusLog("old").map((s) => s.status), ["running", "interrupted"], "logged from step 06 on, restarts included");
  openStore(file); // opening again runs nothing twice
  const v = new DatabaseSync(file).prepare("PRAGMA user_version").get() as { user_version: number };
  assert.equal(v.user_version, 7);
});
