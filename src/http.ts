import type http from "node:http";
import type { Ticket } from "./store.ts";

/**
 * The HTTP plumbing every feature's routes share. A feature (routes/*.ts) is a list of routes plus, if it adds
 * something to a ticket's detail view, a function for that: server.ts only puts the features together.
 */
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Ctx {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  /** The path's capture groups, when the route's path is a RegExp. */
  params: string[];
}

export interface Route {
  method: "GET" | "POST";
  path: string | RegExp;
  /** Returns the response body (sent as 200 JSON), or sends the response itself and returns undefined. */
  handle: (ctx: Ctx) => unknown;
}

export interface Feature {
  routes: Route[];
  /** Extra fields for GET /api/tickets/:id, e.g. ship adds `github`, debug adds `timeline`. */
  detail?: (ticket: Ticket) => Record<string, unknown>;
}

export function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

/** A response other than 200: `return reply(201, ticket)`. */
export const reply = (status: number, body: unknown) => ({ [REPLY]: status, body });
const REPLY = Symbol("status");

export async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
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

/** A string field from a request body: trimmed, required unless said otherwise, at most `max` characters. */
export function text(value: unknown, field: string, max: number, required = true): string {
  const s = typeof value === "string" ? value.trim() : "";
  if (required && !s) throw new HttpError(400, `${field} is required`);
  if (s.length > max) throw new HttpError(400, `${field} is longer than ${max} characters`);
  return s;
}

/** The value, or a 404 with `message` when there is none: `found(store.getTicket(id), "No such ticket")`. */
export function found<T>(value: T | null | undefined, message: string): T {
  if (value == null) throw new HttpError(404, message);
  return value;
}

/** Runs `fn`; an error it throws becomes an HTTP error with its message (a 400 unless said otherwise). */
export async function or<T>(status: number, fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw e instanceof HttpError ? e : new HttpError(status, (e as Error).message);
  }
}

/** The first route whose method and path match handles the request; none: 404. */
export function router(routes: Route[]): (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> {
  return async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const params = typeof r.path === "string" ? (r.path === url.pathname ? [] : null) : url.pathname.match(r.path)?.slice(1);
      if (!params) continue;
      const out = (await r.handle({ req, res, url, params })) as { [REPLY]?: number; body?: unknown } | undefined;
      if (res.headersSent || out === undefined) return;
      return out && typeof out === "object" && REPLY in out ? send(res, out[REPLY]!, out.body) : send(res, 200, out);
    }
    throw new HttpError(404, "Not found");
  };
}
