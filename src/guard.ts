import type { IncomingHttpHeaders } from "node:http";
import { timingSafeEqual } from "node:crypto";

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
 * Every /api call must carry the token the server printed at startup. An agent's approved
 * `curl localhost:…` passes isAllowedRequest, but it doesn't have the token: it lives only in
 * this process's memory and in your browser tab.
 * EventSource can't set headers, so the event stream alone may pass it as ?token=.
 */
export function hasApiToken(headers: IncomingHttpHeaders, url: URL, token: string): boolean {
  const header = headers["x-lab-token"];
  const given = typeof header === "string" ? header : url.pathname === "/api/events" ? url.searchParams.get("token") : null;
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b); // equal lengths: timingSafeEqual throws otherwise
}
