# Upgrading from Agentic SDLC Lab

SDLCopilot was called Agentic SDLC Lab.

- **Data folder:** the default is now `~/.sdlcopilot`. It starts empty (no tickets, no GitHub clones) and prints a new token link. The old `~/.agentic-sdlc-lab` is left untouched: never read, moved or deleted.
- **Keep your old tickets:** `DATA_DIR=~/.agentic-sdlc-lab npm start`. Same database, worktrees, clones and token as before.
- **Token header:** this matters only to scripts calling the API. They must send `X-SDLCopilot-Token`; `X-Lab-Token` is no longer accepted.
- **Audit commits:** now authored `sdlcopilot <sdlcopilot@localhost>` with the message prefix `sdlcopilot:`.
- **Your repos:** `docs/agentic/` is unchanged.
