# Lesson 3: how `agent.ts` drives the agent

The step write-ups in [`docs/steps/`](../steps/) say what each step built and why. The lessons read existing code line by line, for someone who knows Kotlin better than TypeScript. Line links point at the code as of tag `step-02b`.

This one covers [`src/agent.ts`](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts) (since step 06f: `src/core/runner.ts`): the stream of messages, the queue, the approval wait (the heart of the file), and how the tests stand in for the SDK.

## 1. `query()` is a stream: think `Flow<SDKMessage>`

[`agent.ts:81`](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L81) calls the SDK's `query({ prompt, options })`. The SDK starts Claude Code as a child process and returns an **async iterable**: a stream of messages you read one at a time.

[`agent.ts:106`](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L106) reads it with `for await (const msg of messages)`. That's Kotlin's `flow.collect { msg -> … }`: the loop suspends until the next message arrives.

The message types we care about:

| `msg.type` | What it is | What we do with it |
|---|---|---|
| `system` (init) | The session starts and carries a `session_id` | Save it ([L107-L110](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L107-L110)), because resuming needs it |
| `stream_event` | Text arriving a few tokens at a time | `toDelta` → live view only, never stored ([L253](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L253)) |
| `assistant` | A finished block: text, thinking or a tool call | `toItems` → saved as cards ([L231](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L231)) |
| `result` | The run is over: success or an error, plus cost and turns | Cost, final status, or the plan card ([L115-L127](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L115-L127)) |

Live text and stored cards are kept apart on purpose:

- The database holds only finished blocks.
- Partial text goes over SSE and is thrown away. When the finished block arrives, it replaces the streamed text in the UI.

The `try/catch/finally` ([L130-L145](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L130-L145)) is ordinary Kotlin `try/catch/finally`. `finally` is where the runner cleans up whatever happens:

- refuses any approvals still waiting
- decides between "cancelled" and "failed"
- starts the next job

## 2. The queue, and why there are no locks

[`enqueue`](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L61) and [`pump`](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L67) are a one-at-a-time worker:

```ts
if (!active && queue.length) void run(queue.shift()!);
```

- `void run(...)` starts the async function without waiting for it. That's `scope.launch { run(job) }`. `void` tells the reader, and the linter, "I'm not awaiting this on purpose."
- `active` is the only state guarding the queue, and there's no `Mutex`. This is the big difference from Kotlin on the JVM: **Node runs your code on one thread**. Between two `await`s, nothing else can run. So `if (!active)` followed by setting `active` can't be interleaved by another request.
  - In Kotlin it's as if every coroutine ran on one `Dispatchers.Main`-style thread.
  - The catch: anything slow and synchronous blocks everything. `node:sqlite` calls are synchronous, which is fine because they take microseconds.

## 3. Waiting for your approval: a `CompletableDeferred` in a map

This is the trick the whole app rests on.

Before each tool runs, the SDK calls our `canUseTool` ([L95-L98](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L95-L98)) and **awaits the Promise it returns**. While that Promise is unresolved, the agent is suspended: no tokens are spent and nothing runs.

- If `decide()` says allow, we return an already-resolved Promise.
- Otherwise we call [`ask()`](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L149), which returns a Promise nobody has resolved yet. It stores the `resolve` function in the `pending` map, inside `settle`:

```ts
return new Promise((resolve) => {
  ...
  pending.set(id, { ticketId, tool, input, settle });
});
```

Minutes or hours later, your click arrives as an HTTP request. [`answer()`](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L169) looks up the id and calls `settle`, which calls `resolve`. The SDK's `await` returns and the agent carries on.

In Kotlin, `ask()` would create a `CompletableDeferred<PermissionResult>()`, put it in a `ConcurrentHashMap`, and return `deferred.await()`. `answer()` would call `map.remove(id)?.complete(result)`. Same shape. JS has no `CompletableDeferred` class: you build one by catching `resolve` inside `new Promise(...)`.

Three details to notice in `settle` ([L156-L163](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L156-L163)):

1. **`if (!pending.delete(id)) return;`** makes it settle at most once. Your click, a cancel, and the end of the run can all race to settle the same request; only the first wins. `Map.delete` returns whether the key was there, like `map.remove(id) != null`.
2. **Cancel uses the abort signal** ([L155](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L155), [L165](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L165)). Cancelling a ticket aborts the run, and `onAbort` settles the waiting request with "deny". That's coroutine cancellation plus `invokeOnCancellation { … }`. Removing the listener afterwards avoids a leak.
3. **The same item id is saved again with a new state** ([L159](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L159)). The request card goes from `pending` to `approved`/`denied`/`expired` in place, because `saveItem` overwrites by id.

`AskUserQuestion` takes the same path ([L174-L182](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L174-L182)). Your answers go back to the agent through `updatedInput`: we "allow" the tool and rewrite its input to include the answers, keyed by each question's exact text.

## 4. How the tests stand in for the SDK

[`agent.ts:9`](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/src/agent.ts#L9) defines `QueryFn` with the same shape as the real `query()`.

- `server.ts` passes the real one.
- The tests pass an `async function*` generator that yields made-up messages ([`test/agent.test.ts:8`](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/test/agent.test.ts#L8)). A generator is a function that can `yield` values one at a time: the JS version of Kotlin's `flow { emit(…) }`.
- The fake can even play the SDK's side of approvals: `await options.canUseTool!("Bash", …)` ([`test/agent.test.ts:39`](https://github.com/yonatankarp/agentic-sdlc-lab/blob/step-02b/test/agent.test.ts#L39)), then check what came back. That's why the tests spend no tokens.

It's constructor injection without a framework: `createRunner({ store, events, query, … })` is a factory function that takes its dependencies, the way you'd pass interfaces to a Kotlin class constructor.

## What to notice: a waiting approval blocks the whole queue

The queue only moves when `active` is null. A ticket waiting for your approval is still `active`, because its run is suspended, not finished. So **while one ticket waits for you, every other ticket waits too.** If you approve nothing overnight, nothing runs overnight.

Step 02's plan review doesn't have this problem: that run *ends* at the plan and starts again when you click.

## Exercise

Add a timeout to approvals so a forgotten request can't hold the queue forever.

1. Add `requestTimeoutMs` to `RunnerDeps`, and an env var `REQUEST_TIMEOUT_MIN` in `server.ts` (default: off).
2. In `ask()`, start a `setTimeout` that settles the request with a deny ("Nobody answered in time.") and the state `"timed_out"`. Clear the timer in `settle` so an answered request doesn't fire it later.
3. Write the test first, using `node:test`'s fake timers (`mock.timers.enable({ apis: ["setTimeout"] })` and `mock.timers.tick(ms)`), so it takes no real time:
   - a request nobody answers gets denied and the card says `timed_out`
   - a request answered before the timeout stays `approved`, and ticking past the timeout changes nothing
4. Question for the PR description: after a timeout, the agent gets "deny" and keeps going. Is that what you want, or should the run end? Think about what the agent tends to do after a denied Bash command.

Hint: `settle` already makes "first one wins" safe, so the timer is just one more caller of `settle`, like `onAbort`.
