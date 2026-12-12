import type { IncomingHttpHeaders } from "node:http";
import fs from "node:fs";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * This server can approve shell commands, so only the local browser tab may talk to it.
 * - Host must be localhost: blocks DNS rebinding (an attacker's domain resolving to 127.0.0.1), GETs included.
 * - Origin, when present, must be ours: blocks other websites POSTing from your browser.
 * A missing Origin is allowed for non-browser clients such as curl; hasApiToken is what stops those.
 */
export function isAllowedRequest(headers: IncomingHttpHeaders, port: number): boolean {
  const local = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!local.includes(headers.host ?? "")) return false;
  const origin = headers.origin;
  return origin === undefined || local.some((h) => origin === `http://${h}`);
}

/**
 * The API token is made once and only its SHA-256 is kept, in `file`. The token itself lives in
 * your browser. So an agent that reads the file (one approved `cat`) still can't call the API.
 * A plain hash is enough: the token is 32 random bytes, there is nothing to guess.
 * `token` is returned only when the file was just created: show it to the user once.
 */
export function loadOrCreateTokenHash(file: string): { hash: Buffer; token?: string } {
  if (!fs.existsSync(file)) {
    const token = randomBytes(32).toString("base64url");
    fs.writeFileSync(file, sha256(token).toString("hex") + "\n", { mode: 0o600, flag: "wx" });
    return { hash: sha256(token), token };
  }
  const hash = Buffer.from(fs.readFileSync(file, "utf8").trim(), "hex");
  if (hash.length !== 32) throw new Error(`${file} is not a token hash: delete it and restart for a new link`);
  return { hash };
}

/**
 * Every /api call must carry the token. An agent's approved `curl localhost:…` passes
 * isAllowedRequest, but it doesn't have the token.
 * EventSource can't set headers, so the event stream alone may pass it as ?token=.
 */
export function hasApiToken(headers: IncomingHttpHeaders, url: URL, hash: Buffer): boolean {
  const header = headers["x-sdlcopilot-token"];
  const given = typeof header === "string" ? header : url.pathname === "/api/events" ? url.searchParams.get("token") : null;
  return !!given && timingSafeEqual(sha256(given), hash); // both 32 bytes, whatever was sent
}

const sha256 = (s: string) => createHash("sha256").update(s).digest();
