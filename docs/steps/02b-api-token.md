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

On its first start the server makes a random token, saves only the token's SHA-256 in `~/.agentic-sdlc-lab/token-hash`, and prints a link that carries the token itself:

```
Agentic SDLC lab: open this link once, your browser keeps the token:
  http://localhost:3457/#token=Ogvi…Abe0
```

Later starts load the hash and print the plain address. The tab you opened keeps working across restarts. Lost the token (new browser, cleared storage)? Delete `token-hash` and restart for a new link.

Every `/api/` request must send that token in an `X-Lab-Token` header; without it the server answers 401. The page and `app.js` stay public: they hold no secret.

| Piece | Where |
|---|---|
| Make the token once, keep only its hash | `src/guard.ts`, `loadOrCreateTokenHash` |
| Check it on every `/api/` request | `src/guard.ts`, `hasApiToken` |
| Read it from the link, keep it, send it | `public/app.js`, top of the file |

If you know Spring or Ktor: `hasApiToken` is a filter in front of every route, like a `OncePerRequestFilter` or Ktor's `authenticate { }` block, only with one fixed secret instead of users.

This is how Jupyter protects its notebook server, which has the same problem: a local web page that can run code.

## Why the agent can't get the token

The agent runs as your user, on your machine, so "it can't reach the server" is not an option. The question is where the token is:

- **Not on disk.** `token-hash` holds a hash, and you can't get a token back from its hash. An approved `cat ~/.agentic-sdlc-lab/token-hash` gives the agent nothing it can send. The token is never put in an environment variable either, which the agent's process would inherit.
- **In the terminal, once, on the first start.** The agent can't read your terminal. Redirecting that first start's output to a file (`npm start > lab.log`) does put the token on disk, where an approved `cat` can read it.
- **In your browser's `localStorage` for `http://localhost:3457`.** Storage is per origin, and the port is part of the origin. A dev server the agent starts on `localhost:5173` can't read it.
- **Not in the page.** A `curl localhost:3457/` gets the HTML and `app.js`, neither of which contains it.

It is after `#` in the link because browsers never send the fragment to a server. `app.js` moves it into `localStorage` and removes it from the address bar, so it doesn't sit in your history or screenshots.

## Decisions

**Header, not cookie.** A cookie would be simpler: the browser attaches it to every request, `EventSource` included. But cookies ignore the port. A cookie for `localhost:3457` is also sent to `localhost:5173`, so a dev server the agent starts would receive it as soon as you opened its page. A header only goes where `app.js` sends it.

**`?token=` on the event stream only.** `EventSource` can't set headers. So `/api/events` also accepts the token as a query parameter, and no other route does: a token in a URL ends up in more places (history, proxies, logs) than one in a header.

**Save the hash, not the token.** The first version made a new token at every start and kept it only in memory, so the link changed every run. Three ways to make it stay the same:

| Option | What the agent can do |
|---|---|
| Save the token in a file | One approved `cat` gives it the token: the trick this step is meant to stop. |
| Set it yourself in an environment variable | The agent's process inherits the server's environment, so `echo $LAB_TOKEN` shows it. |
| **Save only its hash** (chosen) | Reading the file gives nothing usable. To get in, the agent would have to replace the file and restart the server: two unusual commands to approve. |

It's how a database stores password hashes rather than passwords; in Kotlin terms, the file holds what a `PasswordEncoder` stores. Password hashes are slow on purpose (bcrypt, argon2) because people pick guessable passwords. This token is 32 random bytes, nothing to guess, so a plain SHA-256 is enough.

**Constant-time compare.** The server hashes what the request sent and compares it to the saved hash with `timingSafeEqual`, which takes the same time however many leading bytes match. Over a local socket a timing attack is far-fetched, but the right call costs one line. Both sides are 32-byte hashes whatever was sent, so the lengths always match (`timingSafeEqual` throws when they don't).

**The file is created with `wx` and mode `600`.** `wx` fails if the file appeared in the meantime, instead of overwriting it. `600` keeps other users on the Mac out; it does nothing against the agent, which runs as you.

## What it doesn't stop

- An approved command that reads the browser's profile files from disk, or that attaches a debugger to the server process.
- An approved write to `token-hash` (a hash of the agent's own token) followed by a server restart.

All of these need you to approve something unusual. The token makes the attack need a much more visible command, not an impossible one.
- It's one more layer, not a replacement: the permission gate from step 01 is still what decides what the agent can run.

## Try it

```bash
TARGET_REPO=/path/to/repo npm start
```

```bash
curl -s localhost:3457/api/tickets
```

The second gets `401`. Open the printed link and the board works. Restart the server and reload the tab: it still works, and no link is printed. Delete `~/.agentic-sdlc-lab/token-hash`, restart, and the tab gets `401` until you open the new link.

## Exercise

The server prints the link, but you still copy it by hand. On macOS, `open <url>` opens it in your default browser.

1. Add `OPEN_BROWSER=1`: when it is set and a new token was just made, the server runs `open` on the link after `listen`.
2. Use `execFile`, not `exec`, and say in the PR description why that matters even though the URL is ours. Hint: what does a shell do with `#` and `&`?
3. Question: does running `open` change where the token can be seen? Think about which process gets it as an argument and who can list processes.

## Exercise answers

`OPEN_BROWSER=1` is in `src/server.ts`, in the `listen` callback. It runs only when a new token was just made, because later starts have no link to open.

**Why `execFile`, not `exec`.** `exec` hands one string to a shell (`/bin/sh -c "open http://…"`), and the shell reads it as shell syntax. `execFile` starts `open` directly, with the link as one argument, and no shell is involved. Same URL, both ways:

```
exec("echo " + url)    -> "http://localhost:3457/?a=1"
execFile("echo", [url]) -> "http://localhost:3457/?a=1&b=2#x"
```

The shell took `&` as "run in the background" and tried to run `b=2#x` as a second command. Our link happens to be safe today: the port is a number and the token is base64url (letters, digits, `-`, `_`). So `exec` would work now. The point of `execFile` is that it stays correct when someone later adds a query parameter, or when a value comes from somewhere less tidy. It's the same reason you bind SQL parameters instead of concatenating strings, even for values you trust.

In Kotlin terms, `exec` is `Runtime.exec(arrayOf("sh", "-c", "open $url"))` and `execFile` is `ProcessBuilder("open", url)`.

**Does `open` change where the token can be seen?** A little.

- While `open` runs, the link is in its argument list. Any process running as you can list arguments with `ps -ax -o args`, and that includes the agent. But `open` exits within milliseconds of the server starting, and no agent is running then (unfinished tickets are marked interrupted, not restarted). The agent would have to be polling `ps` at that exact moment.
- `open` hands the link to your browser. From there it's the same as pasting it: the browser may keep the full address in its history file before `app.js` clears it from the address bar. That's the "reads the browser's profile files" case listed above.

Checked with a fake `open` first on `PATH` that records its arguments: it's called once on the first start with exactly the printed link, and not at all with the flag off or on later starts.
