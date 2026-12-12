import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hasApiToken, isAllowedRequest, loadOrCreateTokenHash } from "../../src/core/web/guard.ts";

test("same-origin browser and curl are allowed", () => {
  assert.ok(isAllowedRequest({ host: "localhost:3457", origin: "http://localhost:3457" }, 3457));
  assert.ok(isAllowedRequest({ host: "127.0.0.1:3457" }, 3457));
});

test("other websites and DNS rebinding are blocked", () => {
  assert.ok(!isAllowedRequest({ host: "localhost:3457", origin: "https://evil.example" }, 3457), "cross-site POST");
  assert.ok(!isAllowedRequest({ host: "evil.example:3457" }, 3457), "rebinding: foreign Host");
  assert.ok(!isAllowedRequest({ host: "localhost:9999" }, 3457));
  assert.ok(!isAllowedRequest({}, 3457));
});

test("the token is made once, only its hash is saved, and the API needs it", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sdlcopilot-token-")), "token-hash");
  const first = loadOrCreateTokenHash(file);
  const token = first.token!;
  assert.ok(token.length >= 43, "32 random bytes");
  assert.ok(!fs.readFileSync(file, "utf8").includes(token), "the file holds the hash, not the token");
  // Windows has no Unix modes (Node reports 0o666); there the file is private by living in your profile.
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  const again = loadOrCreateTokenHash(file);
  assert.equal(again.token, undefined, "no new link on later starts");
  assert.deepEqual(again.hash, first.hash);

  const url = (p: string) => new URL(p, "http://localhost");
  const ok = (headers: Record<string, string>, p: string) => hasApiToken(headers, url(p), again.hash);
  assert.ok(ok({ "x-sdlcopilot-token": token }, "/api/tickets"), "header");
  assert.ok(ok({}, `/api/events?token=${token}`), "query, event stream only");
  assert.ok(!ok({}, `/api/tickets?token=${token}`), "query on other routes");
  assert.ok(!ok({}, "/api/tickets"), "missing");
  assert.ok(!ok({ "x-lab-token": token }, "/api/tickets"), "the old header is not accepted");
  assert.ok(!ok({ "x-sdlcopilot-token": "" }, "/api/tickets"), "empty");
  assert.ok(!ok({ "x-sdlcopilot-token": token.slice(0, -1) + (token.endsWith("A") ? "B" : "A") }, "/api/tickets"), "one char off");
  assert.ok(!ok({ "x-sdlcopilot-token": fs.readFileSync(file, "utf8").trim() }, "/api/tickets"), "the hash itself is not a token");

  fs.writeFileSync(file, "garbage");
  assert.throws(() => loadOrCreateTokenHash(file), /delete it/);
});
