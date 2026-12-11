/**
 * What a status means for the rest of the lab: its column, its label and colour on the page, and what it allows.
 * The core has the statuses every ticket can have; features add theirs (Feature.statuses), so a new status is a
 * line in its feature, not here. The page gets the whole table from GET /api/statuses.
 */
export interface StatusInfo {
  /** The board column it shows in. */
  column: (typeof COLUMNS)[number];
  /** What the page calls it: for a status that waits for you, what you need to do. */
  label: string;
  /** Its colour on the page. */
  tone: "neutral" | "active" | "attention" | "danger" | "success" | "merged";
  /** Where it puts the ticket in the phases on the page, when that isn't the ticket's phase. */
  step?: string;
  /** Nothing runs and the worktree is there: a message from you starts a new run. */
  followUp: boolean;
  /** Waiting for you with nothing running: Cancel ends it right away (otherwise Cancel stops the run). */
  resting: boolean;
  /** Cancel applies (the page shows the button). */
  cancellable: boolean;
  /** When a run ends here, it's a milestone (the audit trail records it). */
  recorded: boolean;
  /** What a server restart turns it into: the run that was going is gone. */
  afterRestart?: string;
  /** A feature's own flags (whether a ticket can ship…): the core passes them on to the page and never reads them. */
  [flag: string]: unknown;
}

export const COLUMNS = ["Queued", "Running", "Needs you", "Done", "Stopped"] as const;

type Flags = Partial<Omit<StatusInfo, "column" | "label" | "tone">>;
/** A status: its column, label and tone, then only the flags that are true. */
export const status = (column: StatusInfo["column"], label: string, tone: StatusInfo["tone"], flags: Flags = {}): StatusInfo => ({
  column, label, tone, followUp: false, resting: false, cancellable: false, recorded: false, ...flags,
});

export const CORE_STATUSES: Record<string, StatusInfo> = {
  queued: status("Queued", "Queued", "neutral", { cancellable: true, afterRestart: "interrupted" }),
  running: status("Running", "Running", "active", { cancellable: true, afterRestart: "interrupted" }),
  needs_input: status("Needs you", "Answer needed", "attention", { cancellable: true, afterRestart: "interrupted" }),
  done: status("Done", "Done", "success", { followUp: true, recorded: true }),
  failed: status("Stopped", "Failed", "danger", { followUp: true, recorded: true }),
  interrupted: status("Stopped", "Interrupted", "neutral", { followUp: true }),
  cancelled: status("Stopped", "Cancelled", "neutral", { followUp: true, recorded: true }),
};
