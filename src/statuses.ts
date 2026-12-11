/**
 * Every status a ticket can have, and what each one means for the rest of the lab: one table, so a new status is
 * one row here instead of a list in the store, the runner, the server and the page (which gets it from
 * GET /api/statuses).
 */
export interface StatusInfo {
  /** The board column it shows in. */
  column: (typeof COLUMNS)[number];
  /** Nothing runs and the worktree is there: a message from you starts a new run. */
  followUp: boolean;
  /** Waiting for you with nothing running: Cancel ends it right away (otherwise Cancel stops the run). */
  resting: boolean;
  /** Cancel applies (the page shows the button). */
  cancellable: boolean;
  /** Ship applies: a PR, or a merge into the repo's branch (step 05). */
  shippable: boolean;
  /** When a run ends here, the audit trail is committed (the milestone is the status name). */
  recorded: boolean;
  /** What a server restart turns it into: the run that was going is gone. */
  afterRestart?: "interrupted" | "ship_failed";
}

export const COLUMNS = ["Queued", "Running", "Needs you", "Done", "Stopped"] as const;

const s = (column: StatusInfo["column"], flags: Partial<Omit<StatusInfo, "column">> = {}): StatusInfo => ({
  column, followUp: false, resting: false, cancellable: false, shippable: false, recorded: false, ...flags,
});

export const STATUSES = {
  queued: s("Queued", { cancellable: true, afterRestart: "interrupted" }),
  running: s("Running", { cancellable: true, afterRestart: "interrupted" }),
  needs_input: s("Needs you", { cancellable: true, afterRestart: "interrupted" }),
  spec_review: s("Needs you", { cancellable: true, resting: true }),
  plan_review: s("Needs you", { cancellable: true, resting: true }),
  checking: s("Running", { cancellable: true, afterRestart: "interrupted" }),
  checks_failed: s("Needs you", { cancellable: true, resting: true, followUp: true, recorded: true }),
  reviewing: s("Running", { cancellable: true, afterRestart: "interrupted" }),
  review_failed: s("Needs you", { cancellable: true, resting: true, followUp: true, recorded: true }),
  done: s("Done", { followUp: true, recorded: true, shippable: true }),
  failed: s("Stopped", { followUp: true, recorded: true }),
  interrupted: s("Stopped", { followUp: true }),
  cancelled: s("Stopped", { followUp: true, recorded: true }),
  // Step 05: done → shipping → pr_open → merged | pr_closed (GitHub), or done → merged (a local merge).
  shipping: s("Running", { afterRestart: "ship_failed" }), // the work is done: Retry ships it, no agent run needed
  ship_failed: s("Needs you", { cancellable: true, resting: true, followUp: true, shippable: true }),
  pr_open: s("Done", { followUp: true }), // a follow-up's commits go to the same PR
  merged: s("Done"), // merged and pr_closed: the worktree is gone
  pr_closed: s("Stopped"),
} satisfies Record<string, StatusInfo>;

export type Status = keyof typeof STATUSES;

/** The statuses with a property, e.g. statusesWhere("followUp"). */
export const statusesWhere = (flag: "followUp" | "resting" | "cancellable" | "shippable" | "recorded"): Status[] =>
  (Object.keys(STATUSES) as Status[]).filter((k) => STATUSES[k][flag]);
