import type { FeatureFactory, Run } from "../../core/feature.ts";
import { startRecording } from "./recorder.ts";

/**
 * Step 06: what happened underneath a ticket. Each run's setup and stats (a `run` item), how each tool call was
 * allowed, and the status timeline (the core's status log) for the ticket's detail.
 */
export const debug = (): FeatureFactory => (core) => {
  const recordings = new WeakMap<Run, ReturnType<typeof startRecording>>();
  return {
    name: "debug",
    detail: (ticket) => ({ timeline: core.store.listStatusLog(ticket.id) }),
    on: {
      runStart: (run) => recordings.set(run, startRecording(core, run)),
      message: (run, msg) => recordings.get(run)?.onMessage(msg),
      item: (run, item) => recordings.get(run)?.label(item),
      decision: (run, id, how) => recordings.get(run)?.decided(id, how),
    },
  };
};
