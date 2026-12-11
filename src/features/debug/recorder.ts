import { randomUUID } from "node:crypto";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { Core, NewItem, Run } from "../../core/feature.ts";

/**
 * The Debug tab's record of one run: one `run` item, written when the SDK's init arrives (what the run could use)
 * and overwritten at its result (what it took), and how each tool call was allowed (tools the SDK allows itself,
 * like Read, never ask).
 */
export function startRecording(core: Core, run: Run) {
  const decisions = new Map<string, string>();
  const runId = randomUUID();
  const ticketId = run.ticket.id;
  const meta: Record<string, unknown> = { phase: run.phase.name, run: run.job.label ?? run.phase.name, fresh: run.fresh, ...run.model };
  const save = () => core.addItem(ticketId, { kind: "run", text: String(meta.run), meta }, runId);
  return {
    decided: (toolUseId: string, how: string) => decisions.set(toolUseId, how),

    /** Each SDK message, before its items are stored. */
    onMessage(msg: SDKMessage): void {
      if (msg.type === "system" && msg.subtype === "init") {
        Object.assign(meta, { sessionId: msg.session_id, tools: msg.tools, skills: msg.skills, slashCommands: msg.slash_commands, mcpServers: (msg.mcp_servers ?? []).map((s) => s.name), sdkModel: msg.model });
        save();
      }
      if (msg.type === "result") {
        const u = msg.usage as any;
        Object.assign(meta, {
          // total_cost_usd counts the whole session: the run's own cost is what it added.
          subtype: msg.subtype, turns: msg.num_turns, durationMs: msg.duration_ms, apiMs: msg.duration_api_ms, costUsd: msg.total_cost_usd - run.sessionCostBefore,
          tokens: { input: u?.input_tokens ?? 0, output: u?.output_tokens ?? 0, cacheRead: u?.cache_read_input_tokens ?? 0, cacheWrite: u?.cache_creation_input_tokens ?? 0 },
        });
        save();
      }
    },

    /** A tool's result learns how its call was allowed. */
    label(item: NewItem): void {
      if (item.kind === "tool_result") item.meta.decision = decisions.get(String(item.meta.toolUseId)) ?? "not asked (the SDK allows it)";
    },
  };
}
