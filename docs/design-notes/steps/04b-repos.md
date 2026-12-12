# Step 04b: pick the repository in the UI

Until now the server worked on one repository, given in `TARGET_REPO` at startup. Now each ticket names its own. The new-ticket form has a repository picker, and the board shows tickets from every repo, each card naming its repo, with a filter at the top. `TARGET_REPO` is optional: it only adds one more repo to the list and preselects it.

There are two ways to get a repo into the list:

- **Local:** git repos found under the folders in `REPO_ROOTS` (default `~/Projects`), up to three levels down.
- **GitHub:** type `owner/name` or a github.com link and press "Add from GitHub". The server clones it into its data folder (`<DATA_DIR>/repos/owner/name`), using `gh` (and so your GitHub login, for private repos), or plain `git` over https if `gh` isn't installed.

| Piece | Where |
|---|---|
| Find repos, check a chosen one, clone from GitHub, which commit a ticket starts from | `src/repos.ts`: `findRepos`, `resolveRepo`, `cloneGitHub`, `baseRef`, `fetchClone` |
| `repo` on each ticket; older tickets get theirs from their worktree | `src/store.ts`: migration 5, `fillRepos` |
| The checks keep the ticket's own repo `.git` read-only | `src/checks.ts`: `RunCheck` takes the repo |
| `GET/POST /api/repos`; forms, worktree and review diff use the ticket's repo | `src/server.ts` |
| Repo picker, "Add from GitHub", board filter, repo on each card | `public/app.js`, `public/index.html` |

## Decisions

Yours:
- **Each ticket has its repo** and the board shows them all, instead of switching between one active repo at a time.
- **Local repos and GitHub repos.**

Mine:

- **Only repos the lab was told about can be picked.** That means repos under `REPO_ROOTS`, GitHub clones, and `TARGET_REPO`.
  - The API is the trust boundary, and agents can reach localhost. A `curl` from a prompt-injected agent shouldn't be able to point the lab at your home folder.
  - A path is resolved first (`realpath`, so `..` and symlinks can't escape), then checked to be inside an allowed folder.
  - In Kotlin terms: `resolveRepo` is the one function that turns an untrusted `String` into a value the rest of the code can trust, like a value class with a validating factory.
- **No path text box.** A browser's folder picker never tells the page the real path, so picking "any folder" would mean typing it. `REPO_ROOTS` covers that with one setting instead of a free-for-all.
- **A GitHub name is checked before anything runs.** It must look like `owner/name`, and neither part may start with `-`. The name is passed to `gh repo clone` as an argument, and `--upload-pack=…` would be read as an option there, which can run commands. Arguments go in an array (`execFile`), never through a shell.
- **A clone starts each ticket from GitHub's current default branch.** The server fetches before creating the worktree and branches from `origin/HEAD`, so tickets don't pile up on a stale copy. A local repo still branches from its current commit: it's your checkout, and you fetch it yourself.
- **The review diff uses the same base**, so changes upstream since the ticket started don't show up as the ticket's.
- **A failed clone leaves nothing behind**, so trying again works.
- **Forms follow the repo.** A repo can bring its own intent forms (step 03d), so the form list reloads when you pick another repo.
- **Older tickets aren't lost.** Their repo is worked out at startup from the worktree's git link (`git rev-parse --git-common-dir` points into the repo's `.git`). If the worktree is gone, they get `TARGET_REPO`, which was every ticket's repo before this step.

## Tried for real

- **Started without `TARGET_REPO`:** it listed 5 repos from the scratch folder. The old ticket kept its repo, and its card shows it.
- **A wrong `TARGET_REPO`** now prints one line ("there is no folder …") instead of a stack trace.
- **In the browser:**
  - picking a repo loaded its forms;
  - adding `octocat/Hello-World` cloned it and selected it;
  - the filter showed only that repo's tickets, then only `s3repo`'s.
- **Through the API:**
  - `--upload-pack=x/y` and a non-GitHub link were refused before anything ran;
  - a repo that doesn't exist got a 400 with `gh`'s message, and no folder was left behind;
  - a ticket for `$HOME` was refused as outside the allowed folders.
- **Unit tests use real git:**
  - discovery skips repos inside repos, `node_modules`, hidden folders and worktrees;
  - a clone's ticket starts from upstream's newer commit;
  - its review diff leaves that commit out.

No ticket has run on a clone with a real agent yet.

## What it doesn't do

- **Update clones in the background.** They're fetched only when a ticket starts. Removing a clone means deleting its folder.
- **Push or open PRs.** That's step 05, and it will need to know whether a repo came from GitHub.
- **Other hosts** (GitLab and others). `parseGitHub` accepts github.com only.
- **Rescan without a reload.** A repo you create under `REPO_ROOTS` shows up the next time the page loads.

## Exercise

1. `findRepos` stops at the first `.git` it finds, so a repo inside another repo isn't listed. When would you want it to be, and how would you tell a project from a vendored copy?
2. Two tickets on the same GitHub clone start minutes apart, and the second fetch moves `origin/HEAD`. What does each ticket's review diff compare against, and is that right?
