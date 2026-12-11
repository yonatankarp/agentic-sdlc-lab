import type { Feature } from "../http.ts";
import type { Store } from "../store.ts";

/** The Debug tab's timeline (its other data are items the runner records). */
export function debug(store: Store): Feature {
  return { routes: [], detail: (ticket) => ({ timeline: store.listStatusLog(ticket.id) }) };
}
