import type { IncomingHttpHeaders } from "node:http";

/**
 * This server can approve shell commands, so only the local browser tab may talk to it.
 * - Host must be localhost: blocks DNS rebinding (an attacker's domain resolving to 127.0.0.1), GETs included.
 * - Origin, when present, must be ours: blocks other websites POSTing from your browser.
 * A missing Origin is allowed for non-browser clients such as curl.
 */
export function isAllowedRequest(headers: IncomingHttpHeaders, port: number): boolean {
  const local = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!local.includes(headers.host ?? "")) return false;
  const origin = headers.origin;
  return origin === undefined || local.some((h) => origin === `http://${h}`);
}
