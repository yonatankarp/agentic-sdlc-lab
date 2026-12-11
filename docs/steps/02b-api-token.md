# Step 02b: the API needs a token

A small hardening step after step 02. It answers the last question of the [step 02 exercise](02-plan-gate.md#exercise) and closes the gap it points at.

## The gap

`guard.ts` lets a request in when its `Host` is localhost and its `Origin` is either ours or missing. The browser always sends `Origin` on a POST, so other websites are blocked. `curl` sends no `Origin`, so it was let in.

That matters because the agent can run `curl` too. If you approve one Bash command like

```bash
curl -s localhost:3457/api/tickets -H 'Content-Type: application/json' -d '{"prompt":"…"}'
```

the agent has just created a ticket of its own. With step 02's plan gate it could also approve the plan of another ticket waiting for review. The only protection was that you read every command before approving it. A long command, or one hidden in a script the agent wrote, gets past a tired reader.

## The fix

The server makes a random token when it starts and prints a link that carries it:

```
Agentic SDLC lab on http://localhost:3457/#token=Ogvi…Abe0
```

Every `/api/` request must send that token in an `X-Lab-Token` header; without it the server answers 401. The page and `app.js` stay public: they hold no secret.

| Piece | Where |
|---|---|
| Make the token: 32 random bytes | `src/server.ts`, `TOKEN` |
| Check it on every `/api/` request | `src/guard.ts`, `hasApiToken` |
| Read it from the link, keep it, send it | `public/app.js`, top of the file |

If you know Spring or Ktor: `hasApiToken` is a filter in front of every route, like a `OncePerRequestFilter` or Ktor's `authenticate { }` block, only with one fixed secret instead of users.

This is how Jupyter protects its notebook server, which has the same problem: a local web page that can run code.

## Why the agent can't get the token

The agent runs as your user, on your machine, so "it can't reach the server" is not an option. The question is where the token is:

- **In the server's memory**, made fresh at each start. It is never written to a file or put in an environment variable, which the agent's process would inherit.
- **In the terminal where you started the server.** The agent can't read your terminal. Redirecting the server's output to a file (`npm start > lab.log`) does put the token on disk, where an approved `cat` can read it.
- **In your browser's `localStorage` for `http://localhost:3457`.** Storage is per origin, and the port is part of the origin. A dev server the agent starts on `localhost:5173` can't read it.
- **Not in the page.** A `curl localhost:3457/` gets the HTML and `app.js`, neither of which contains it.

It is after `#` in the link because browsers never send the fragment to a server. `app.js` moves it into `localStorage` and removes it from the address bar, so it doesn't sit in your history or screenshots.

## Decisions

**Header, not cookie.** A cookie would be simpler: the browser attaches it to every request, `EventSource` included. But cookies ignore the port. A cookie for `localhost:3457` is also sent to `localhost:5173`, so a dev server the agent starts would receive it as soon as you opened its page. A header only goes where `app.js` sends it.

**`?token=` on the event stream only.** `EventSource` can't set headers. So `/api/events` also accepts the token as a query parameter, and no other route does: a token in a URL ends up in more places (history, proxies, logs) than one in a header.

**Constant-time compare.** `timingSafeEqual` takes the same time however many leading characters match. Over a local socket a timing attack is far-fetched, but the right call costs one line. It throws when the lengths differ, hence the length check first.

**New token each start, not a file.** Saving it in `~/.agentic-sdlc-lab/token` would survive restarts. But then `cat` of one file gives it away, and that's exactly the approved-command trick this step stops. The cost: after a server restart, the open tab gets 401 until you open the new link.

## What it doesn't stop

- An approved command that reads the browser's profile files from disk, or that attaches a debugger to the server process. Both need you to approve something unusual. The token makes the attack need a much more visible command, not an impossible one.
- It's one more layer, not a replacement: the permission gate from step 01 is still what decides what the agent can run.

## Try it

```bash
TARGET_REPO=/path/to/repo npm start
```

```bash
curl -s localhost:3457/api/tickets
```

The second gets `401`. Open the printed link and the board works. Restart the server, reload the tab, and you get the "stale token" message until you open the new link.

## Exercise

The server prints the link, but you still copy it by hand. On macOS, `open <url>` opens it in your default browser.

1. Add `OPEN_BROWSER=1`: when it is set, the server runs `open` on the link after `listen`.
2. Use `execFile`, not `exec`, and say in the PR description why that matters even though the URL is ours. Hint: what does a shell do with `#` and `&`?
3. Question: does running `open` change where the token can be seen? Think about which process gets it as an argument and who can list processes.
