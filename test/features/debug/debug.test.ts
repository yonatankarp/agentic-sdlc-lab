import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, msg, result } from "../../lab.ts";

test("the Debug tab's record: one run item (setup, then stats), tool results with how each call was allowed", async () => {
  const { store, runner, statusIs, nextRequest } = setup(async function* (options) {
    const ctx = (toolUseID: string) => ({ signal: options.abortController!.signal, toolUseID }) as any;
    yield msg({ type: "system", subtype: "init", session_id: "s-1", tools: ["Read", "Bash"], skills: ["pdf"], slash_commands: ["/review"], mcp_servers: [], model: "claude-x" });
    yield msg({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu-1", name: "Read", input: { file_path: "/tmp/wt-t-1/a.js" } }, { type: "tool_use", id: "tu-2", name: "Bash", input: { command: "npm test" } }] }, session_id: "s-1" });
    await options.canUseTool!("Bash", { command: "npm test" }, ctx("tu-2")); // asks you: denied below
    yield msg({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu-1", content: "x".repeat(9000) }, { type: "tool_result", tool_use_id: "tu-2", content: [{ type: "text", text: "denied" }], is_error: true }] }, session_id: "s-1" });
    yield msg({ type: "result", subtype: "success", result: "ok", total_cost_usd: 0.03, num_turns: 3, duration_ms: 1500, duration_api_ms: 1200, usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 300, cache_creation_input_tokens: 40 }, session_id: "s-1" });
  });
  const done = statusIs("done");
  const request = nextRequest();
  runner.enqueue("t-1", "p");
  runner.answer((await request).id, { allow: false });
  await done;

  const items = store.listItems("t-1");
  const runs = items.filter((i) => i.kind === "run");
  assert.equal(runs.length, 1, "written at the start and updated at the end: one item");
  assert.deepEqual(
    { run: runs[0].meta.run, tools: runs[0].meta.tools, skills: runs[0].meta.skills, slash: runs[0].meta.slashCommands, turns: runs[0].meta.turns, ms: runs[0].meta.durationMs, cost: runs[0].meta.costUsd, tokens: runs[0].meta.tokens },
    { run: "build", tools: ["Read", "Bash"], skills: ["pdf"], slash: ["/review"], turns: 3, ms: 1500, cost: 0.03, tokens: { input: 10, output: 20, cacheRead: 300, cacheWrite: 40 } },
  );
  const results = items.filter((i) => i.kind === "tool_result");
  assert.deepEqual(results.map((r) => [r.meta.toolUseId, r.meta.decision, r.meta.isError]), [
    ["tu-1", "not asked (the SDK allows it)", false],
    ["tu-2", "asked you: denied", true],
  ]);
  assert.match(results[0].text, /^x{8000}\n\[cut: 9000 characters in all\]$/);
  assert.equal(items.find((i) => i.kind === "tool" && i.meta.tool === "Bash")!.meta.toolUseId, "tu-2");
  assert.deepEqual(store.listStatusLog("t-1").map((s) => s.status), ["queued", "running", "needs_input", "running", "done"]);
});
