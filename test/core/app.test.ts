import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultDataDir, startServer } from "../../src/app.ts";
import type { QueryFn } from "../../src/core/runner.ts";

test("defaultDataDir is ~/.sdlcopilot", () => {
  assert.equal(defaultDataDir("/h"), path.join("/h", ".sdlcopilot"));
  assert.equal(defaultDataDir(), path.join(os.homedir(), ".sdlcopilot"));
});

test("first start prints the token link, a restart names SDLCopilot and keeps the token", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sdlcopilot-app-"));
  const env = { DATA_DIR: path.join(dir, "data"), REPO_ROOTS: path.join(dir, "repos"), PORT: "0", PR_POLL_MIN: "60" };
  fs.mkdirSync(env.REPO_ROOTS);
  const deps = {
    env,
    query: (() => (async function* () {})()) as unknown as QueryFn,
    gh: async () => "",
    runCheck: async () => ({ exitCode: 0, output: "", timedOut: false, durationMs: 0 }),
  };
  const lines: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void lines.push(a.join(" "));
  try {
    const first = await startServer(deps);
    assert.equal(typeof first.token, "string");
    assert.ok(lines.includes("SDLCopilot: open this link once, your browser keeps the token:"));
    assert.ok(lines.some((l) => l.includes(`#token=${first.token}`)));
    first.server.close();
    first.server.closeAllConnections();

    lines.length = 0;
    const second = await startServer(deps);
    assert.equal(second.token, undefined);
    assert.ok(lines.some((l) => l.startsWith("SDLCopilot on http://localhost:") && l.includes("lost the token?")));
    assert.ok(!lines.some((l) => /agentic|SDLC lab/i.test(l)));
    second.server.close();
    second.server.closeAllConnections();
  } finally {
    console.log = log;
  }
});
