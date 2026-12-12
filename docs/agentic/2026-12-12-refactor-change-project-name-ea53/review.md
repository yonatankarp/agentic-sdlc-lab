# Review: [Refactor] Change project name

| | |
|---|---|
| Ticket | `t-mxkcanly-ea53` |
| Rounds | 1 |

## Round 1: passed

2026-12-12 14:05:15 UTC · strong (high), opus

The change does what the spec and plan ask, and I found nothing blocking. Everything users see and everything the tool writes now uses SDLCopilot / sdlcopilot. The server accepts only the new token header. The default data folder is `~/.sdlcopilot`, and the file names inside it are unchanged. The README is rebuilt with the four badges and four screenshots, which I opened: they show only demo data. The user guide, developer doc, upgrade note and design notes all exist, the design-note files are pure moves, and the planned tests are in place. I have three suggestions, none of them required.

### Suggestions

- **Screenshot server passes your own shell settings through (TARGET_REPO, MODEL_*, TIER_*)** (`test/e2e/serve.ts`): serve.ts builds the server's env as `{ ...process.env, DATA_DIR, REPO_ROOTS, PORT, PR_POLL_MIN }`, so any settings in the developer's shell reach the server unchanged. If TARGET_REPO is set, the server checks and lists a real repo, which breaks R14's "never reads the user's real repos" (the `noPrivate` check would most likely fail the run before the path leaks into an image). If MODEL_* or TIER_* are set, the model labels in the screenshots change (e.g. "strong (opus)", "Models: spec strong…"), so retaking the shots with an unchanged UI no longer gives the same images. Fix: delete TARGET_REPO and the MODEL_*/TIER_* variables when the server runs for screenshots, for example in the screenshots config's `webServer.env` or with a flag that serve.ts reads.
- **Board alt text names a Running column that is empty in the image** (`README.md`): The alt text reads "tickets in Needs you, Running and Done columns", but in board.png the Running column says "Nothing here". The tickets are in Needs you (2) and Done (1). Change it to something like "The board: tickets in the Needs you and Done columns with their status pills" so it describes what the picture shows (R12).
- **New-ticket screenshot shows the per-phase model choices only as a collapsed summary** (`test/e2e/screenshots.spec.ts`): R12 says the new-ticket image shows "the per-phase model choices", and the alt text says "models per phase". In new-ticket.png the Models disclosure is closed and only its one-line summary is visible ("Models: spec strong, plan strong, build balanced, review strong"). That is defensible, but expanding the disclosure before the dialog screenshot would show the actual choices.
