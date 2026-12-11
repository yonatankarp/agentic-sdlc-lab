import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { REVIEW_TOOLS } from "../../../src/features/review/index.ts";
import { PASS, setup, msg, result, isReview, verdict, BLOCKING, SUGGESTION } from "../../lab.ts";

test("a passing build is reviewed in a new session, read-only, on the review tier; no blocking findings: done", async () => {
  const { store, runner, calls, prompts, statusIs } = setup(async function* (o) {
    yield isReview(o) ? verdict([SUGGESTION]) : result(0.01);
  }, "build", { checkCommand: "npm test", checks: [PASS], review: { maxRounds: 2, diff: () => "diff --git a/math.js b/math.js\n+fixed" } });
  const reviewing = statusIs("reviewing");
  const done = statusIs("done");
  runner.enqueue("t-1", "build");
  await reviewing;
  await done;

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].tools, REVIEW_TOOLS, "it reads; it can't edit, run commands or ask");
  assert.equal(calls[1].resume, undefined, "it never saw the build's conversation");
  assert.deepEqual([calls[1].model, calls[1].effort], ["opus", "high"]);
  assert.match(prompts[1], /<diff>\ndiff --git a\/math\.js b\/math\.js\n\+fixed\n<\/diff>/);
  assert.match(prompts[1], /<request>\np\n<\/request>/);
  assert.match(prompts[1], /The agreed checks \(`npm test`\) pass\./);
  const t = store.getTicket("t-1")!;
  assert.equal(t.sessionId, "s-1", "the build's session stays the ticket's: fix runs resume it");
  assert.equal(t.costUsd, 0.04);
  const review = store.listItems("t-1").find((i) => i.kind === "review")!;
  assert.deepEqual([review.meta.round, review.meta.blocking, review.meta.model], [1, 0, "opus"]);
  assert.match(review.text, /### Suggestions\n\n- \*\*Name the constant\*\*/);
});

test("blocking findings go back to the build's session; a fix may change a test only with your approval; then it waits", async () => {
  const worktree = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lab-rev-")));
  let builds = 0;
  let testEdit: unknown;
  let codeEdit: unknown;
  const { store, runner, calls, prompts, recorded, statusIs, nextRequest } = setup(async function* (o) {
    if (isReview(o)) return yield verdict([BLOCKING, SUGGESTION]);
    if (++builds === 2) {
      const ctx = { signal: o.abortController!.signal } as any;
      codeEdit = await o.canUseTool!("Edit", { file_path: path.join(worktree, "math.js") }, ctx);
      testEdit = await o.canUseTool!("Edit", { file_path: path.join(worktree, "test", "math.test.js") }, ctx);
    }
    yield result(0.01);
  }, "build", { checkCommand: "npm test", checks: [PASS], worktree, review: { maxRounds: 1, diff: () => "+change" } });
  const request = nextRequest();
  const waiting = statusIs("review_failed");
  runner.enqueue("t-1", "build");

  const req = await request;
  assert.match(req.text, /^A fix run wants to change a test\. Edit: .*math\.test\.js$/);
  runner.answer(req.id, { allow: true });
  await waiting;

  assert.deepEqual((codeEdit as any).behavior, "allow", "fixing the code itself doesn't ask");
  assert.deepEqual((testEdit as any).behavior, "allow", "you approved it");
  assert.equal(calls.length, 4, "build, review, fix, review again: then maxRounds is used up");
  assert.equal(calls[2].resume, "s-1", "the fix continues the build's session");
  assert.match(prompts[2], /found blocking problems:\n\n1\. Negatives not handled \(math\.js\)\n   AC2 says add\(-1, 1\) is 0\./);
  assert.doesNotMatch(prompts[2], /Name the constant/, "suggestions don't go back");
  const reviews = store.listItems("t-1").filter((i) => i.kind === "review");
  assert.deepEqual(reviews.map((r) => r.meta.round), [1, 2]);
  assert.equal(store.getTicket("t-1")!.costUsd.toFixed(6), "0.070000", "the build's session, 0.01 in all (a resumed session's total covers both runs), and two reviews at 0.03: the reviews don't double-count the build");
  await new Promise((r) => setImmediate(r)); // the run records its trail as it ends, just after the status
  assert.deepEqual(recorded, ["review failed"]);
});

test("a build that changed nothing isn't reviewed; a reviewer without a findings list stops the ticket for you", async () => {
  const empty = setup(async function* () {
    yield result(0.01);
  }, "build", { review: { maxRounds: 2, diff: () => "" } });
  const done = empty.statusIs("done");
  empty.runner.enqueue("t-1", "build");
  await done;
  assert.equal(empty.calls.length, 1);

  const broken = setup(async function* (o) {
    yield isReview(o) ? msg({ type: "result", subtype: "success", result: "LGTM", total_cost_usd: 0.01, num_turns: 1, session_id: "s-r" }) : result(0.01);
  }, "build", { review: { maxRounds: 2, diff: () => "+x" } });
  const failed = broken.statusIs("review_failed");
  broken.runner.enqueue("t-1", "build");
  await failed;
  assert.match(broken.store.listItems("t-1").at(-1)!.text, /no findings list/);
  assert.ok(broken.runner.cancel("t-1"), "review_failed rests: it can be cancelled");
});
