import type { RunCheck } from "../checks.ts";
import { fixPrompt } from "../phases.ts";
import type { Ticket } from "../store.ts";
import type { Core } from "./core.ts";

/**
 * Step 03: runs the agreed checks after a successful build run. Pass: on to the review. Fail: the agent gets the
 * output and another run to fix it, until maxFixRounds; then the ticket waits for you.
 */
export function createVerify(core: Core, runCheck: RunCheck, maxFixRounds: number, onPass: (ticket: Ticket, reviewRound: number) => void) {
  const { addItem, setStatus, enqueue } = core;
  return async function verify(ticket: Ticket, fixRound: number, reviewRound: number, signal: AbortSignal): Promise<void> {
    const command = ticket.checkCommand;
    if (!command) return onPass(ticket, reviewRound);
    setStatus(ticket.id, "checking");
    const r = await runCheck(command, ticket.worktree, ticket.repo, signal);
    if (signal.aborted) return void setStatus(ticket.id, "cancelled");
    const passed = r.exitCode === 0 && !r.timedOut;
    const meta = { command, passed, exitCode: r.exitCode, timedOut: r.timedOut, durationMs: r.durationMs, fixRound };
    addItem(ticket.id, { kind: "check", text: r.output.slice(-16_000), meta });
    if (passed) onPass(ticket, reviewRound);
    else if (fixRound >= maxFixRounds) setStatus(ticket.id, "checks_failed");
    else enqueue(ticket.id, fixPrompt(command, r), true, fixRound + 1, { reviewRound });
  };
}
