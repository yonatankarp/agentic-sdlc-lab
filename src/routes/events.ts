import type { EventEmitter } from "node:events";
import type { Feature } from "../http.ts";

/** Server-sent events: every ticket, item and streamed-text change, as it happens. */
export function eventStream(events: EventEmitter): Feature {
  return {
    routes: [{
      method: "GET",
      path: "/api/events",
      handle: ({ req, res }) => {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        const forward = (name: string) => (data: unknown) => res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
        const listeners = { ticket: forward("ticket"), item: forward("item"), delta: forward("delta") };
        for (const [name, fn] of Object.entries(listeners)) events.on(name, fn);
        const heartbeat = setInterval(() => res.write(": ping\n\n"), 25_000);
        req.on("close", () => {
          clearInterval(heartbeat);
          for (const [name, fn] of Object.entries(listeners)) events.off(name, fn);
        });
      },
    }],
  };
}
