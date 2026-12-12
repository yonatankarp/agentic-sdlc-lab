import http from "node:http";

/**
 * A stand-in for Anthropic's Messages API, for the end-to-end test that runs the real Agent SDK: everything but the
 * model is real (the SDK and its CLI, the tools, canUseTool, the check sandbox, git). It answers like a model would,
 * scripted by what the request offers:
 * - a StructuredOutput tool (spec, plan, review): calls it with an answer for its schema;
 * - the Write tool (the build): writes the fixed math.js in the working directory;
 * - anything else, or once its tool call has been answered: "Done."
 */
export async function startFakeModel(): Promise<{ url: string; requests: () => number; close: () => void }> {
  let count = 0;
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.method !== "POST" || !req.url?.startsWith("/v1/messages") || req.url.includes("count_tokens")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ input_tokens: 1 }));
    }
    count++;
    const body = JSON.parse(raw);
    const tools: { name: string; input_schema?: { properties?: Record<string, unknown> } }[] = body.tools ?? [];
    // Our tool call was answered when the conversation's last block is its result. The CLI appends notes of its own
    // (role "system": the budget) after the conversation, and a resumed session's next prompt comes after the result.
    const last = [...body.messages].reverse().find((m: { role: string }) => m.role !== "system");
    const answered = Array.isArray(last?.content) && last.content.at(-1)?.type === "tool_result";
    const structured = tools.find((t) => t.name === "StructuredOutput");
    const cwd = raw.match(/Primary working directory: ([^\\]+)\\n/)?.[1];
    let block: Record<string, unknown> = { type: "text", text: "Done." };
    if (!answered && structured) block = { type: "tool_use", id: "toolu_out", name: "StructuredOutput", input: answerFor(Object.keys(structured.input_schema?.properties ?? {})) };
    else if (cwd && tools.some((t) => t.name === "Write")) {
      // The build: a Bash command first (sandboxed: it runs without asking), then the Write, then done.
      const after = answered ? last.content.at(-1).tool_use_id : null;
      if (!answered) block = { type: "tool_use", id: "toolu_bash", name: "Bash", input: { command: "echo sandboxed > ran.txt", description: "Write a file" } };
      else if (after === "toolu_bash") block = { type: "tool_use", id: "toolu_write", name: "Write", input: { file_path: `${cwd}/math.js`, content: "export const add = (a, b) => a + b;\n" } };
    }
    stream(res, body.model, block);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, requests: () => count, close: () => server.close() };
}

function answerFor(fields: string[]): Record<string, unknown> {
  if (fields.includes("spec")) return { spec: "## Problem\nadd() subtracts.\n\n## Acceptance criteria\nAC1: add(2, 3) is 5." };
  if (fields.includes("plan")) return { plan: "## Steps\n1. Use + in add() (math.js).", checkCommand: `test -f node_modules/dep/package.json && node -e "import('./math.js').then((m) => process.exit(m.add(2, 3) === 5 ? 0 : 1))"` };
  if (fields.includes("findings")) return { summary: "add() now adds, as the plan says.", findings: [] };
  throw new Error(`The fake model has no answer for ${fields.join(", ")}`);
}

/** One assistant message, as the API streams it (server-sent events). */
function stream(res: http.ServerResponse, model: string, block: Record<string, unknown>) {
  const tool = block.type === "tool_use";
  const events: Record<string, unknown>[] = [
    { type: "message_start", message: { id: "msg_fake", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: tool ? { ...block, input: {} } : { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: tool ? { type: "input_json_delta", partial_json: JSON.stringify(block.input) } : { type: "text_delta", text: block.text } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } },
    { type: "message_stop" },
  ];
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const e of events) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  res.end();
}
