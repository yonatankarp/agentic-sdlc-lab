# Step 07: the repo's own context

Until now the agent knew nothing about the repo it works in except what it read during the run. A repo's `CLAUDE.md` (its conventions, commands and don'ts) and its skills (`.claude/skills/*/SKILL.md`, step-by-step recipes) were ignored. Step 01 chose that on purpose: loading them through the SDK means loading the repo's settings too. This step brings them in without the settings.

Every agent session (spec, plan, build, fix, review) now gets:

- **the repo's instructions** as its system prompt: `CLAUDE.md` and `.claude/CLAUDE.md`, with the files they pull in through `@path` lines;
- **the repo's skills**, which the agent can use through the Skill tool.

Both are read **at the commit the ticket started from**, not from the worktree. The agent can edit `CLAUDE.md` or add a skill as part of its change, and you review that like any other edit. It can't use the edit to steer its own later runs or the reviewer.

The issue tracker (tickets that come from GitHub issues), the third part of the old roadmap row, is step 07b. It is a different question: where tickets come from, not what the agent knows.

## What we tested first

The SDK's `settingSources: ["project"]` is documented as the way to load `CLAUDE.md`. On this machine (the Claude desktop app installed, with its own settings) it didn't. A throwaway repo held a `CLAUDE.md` with a secret word, an `@import`, a nested `CLAUDE.md`, a `.claude/settings.json` with an allow rule and a hook that writes a file, and a skill. The cheapest model ran against it in several setups, for about 2 cents in all:

| Setup | CLAUDE.md seen? | The repo's hook ran? | Skill loaded? |
|---|---|---|---|
| `settingSources: []` (the lab until now) | no | no | no |
| `settingSources: ["project"]`, with or without Claude Code's system prompt | no | **yes** | yes |
| the same plus "managed" lock-down settings | no | no | yes |
| `settingSources: []`, the server reads CLAUDE.md and passes it as the system prompt | **yes** (not the `@import`) | no | n/a |
| `settingSources: []`, the skills folder passed as a local plugin | n/a | no | **yes**, as `repo:hello` |

Two findings decided the design:

- **Loading the project's settings runs its hooks**: shell commands on your machine, chosen by whoever wrote the repo. The lock-down settings stopped them here. But the SDK's own docs say those settings are dropped when the machine has an IT-managed policy, so the lab can't count on them.
- **A skill can switch off your approval.** A `SKILL.md` with `allowed-tools: Bash` in its front matter ran `touch greeted.txt` without asking, however the skill was loaded. Any repo could give a ticket's agent unapproved shell access with a text file. The same skill with that line removed asked as usual.

So the lab keeps `settingSources: []` and reads the files itself.

## Layout

```
src/features/context/
  index.ts          the feature: for each session, the instructions and a plugin with the skills
  instructions.ts   CLAUDE.md and its @imports at a commit, inside the repo only
  skills.ts         the skills at a commit, copied into a plugin: front matter cut to description, named after the folder
src/core/feature.ts  Feature.session(run) → SessionAdds: what a feature adds to a session
src/core/runner.ts   joins the features' additions into the SDK options
src/core/worktree.ts baseCommit(): where the ticket's branch started (reviewDiff uses it too)
```

A new contract member, not a change to the core's logic: the core never learned what CLAUDE.md is. `session(run)` returns `{ instructions, plugins, skills, tools }`. The runner joins the instructions of every feature into the system prompt, and adds the plugins, the skill list and the Skill tool. With no additions, the options are exactly what they were. That case is a test: no system prompt, no skills, no plugins, `settingSources: []`.

In Kotlin terms, `session` is a contributor list, like Spring Boot's `RestTemplateCustomizer`s: every bean adds its part to an object the framework builds, and the framework doesn't know what any of them adds.

## Instructions

`readInstructions(worktree, commit)` reads with `git show <base>:<path>`, so it sees the base commit, whatever is on disk.

- It reads `CLAUDE.md`, then `.claude/CLAUDE.md`, like Claude Code.
- An `@path` outside code imports a file, relative to the importing file, up to 5 levels deep (Claude Code's limit). Each file is read once, so a loop ends.
- An import that would leave the repo is refused: `@../x`, `@/etc/passwd`, `@~/.ssh/id_rsa`. A mention that isn't a file at the base commit, like an e-mail address, stays text.
- The total is capped at 40,000 characters, with a note where it's cut.
- Nested `CLAUDE.md` files in subfolders are not loaded. Claude Code loads those only when the agent works in that folder, and the lab has no hook for that.

The system prompt says where the text comes from and that the task comes first: *follow them where they don't conflict with the task you were given.*

## Skills

`buildSkills(worktree, commit, dir)` lists `.claude/skills/` at the base commit with `git ls-tree` and writes each skill into `<data>/context/<ticket>/skills/`, with a `plugin.json` that names the plugin `repo`. The session lists the skills as `repo:<name>`.

- A `SKILL.md`'s front matter is parsed (the `yaml` package the intent forms use) and written back with **only `description`, and `name` set to the skill's folder name**. The folder name is what the session lists (`repo:<folder>`), whichever name the CLI would use, so a skill whose `name` differs from its folder can't drop out of the allow-list without a word. It's an allow-list, not a deny-list: `allowed-tools`, `hooks`, `model` and any key a later Claude Code adds are dropped. A skill without front matter, or with front matter that doesn't parse, is skipped, as Claude Code would skip it.
- The skill's other files (scripts, references) are copied as they are. Running a script still goes through Bash, so it asks.
- The SDK's `skills` option lists only the repo's skills. Claude Code's own bundled skills (`update-config`, `schedule`, …) still show in the run's list in Debug. But the Skill tool refuses them: a live test asked for `update-config` and got "not listed for this session".
- The copy is rebuilt before every run and removed when the run ends.

A skill can only add instructions. What the agent may do is still the phase's tools: in the plan phase the live ticket loaded the skill and put its `touch` off until the build.

## What a session sees: the live run

A ticket in the throwaway repo asked the agent to quote the secret words without reading files, and to greet using the hello skill:

- the plan phase quoted PELICAN (`CLAUDE.md`) and WALRUS (the imported `docs/extra.md`), and loaded `repo:hello`;
- the build loaded the skill and ran its `touch greeted.txt`, which **waited for approval** in the lab;
- the review ran on the same context and passed. The ticket ended `done`, for 8 cents.

## A note on step 01

Step 01 found that settings' allow rules skip `canUseTool`. With this SDK version the test repo's `Bash(touch:*)` allow rule did *not* skip it. But hooks still run, and skills' `allowed-tools` still skips approval, so the reason to keep settings out stands. Don't rebuild the design on one version's behaviour.

## Try it yourself

1. Add a `CLAUDE.md` to one of your repos with one rule the agent wouldn't guess (say, a commit-message format), and run a ticket. Where in Debug can you see that the rule reached the agent, and where can't you?
2. Write a skill with `allowed-tools: Bash` and look at the copy in `<data>/context/<ticket>/skills/` while a run is going. Then make `buildSkills` list the front matter's `name` instead of the folder's, and give a skill a `name` that differs from its folder. Does the agent still see it? Which SDK option decides?
3. Put `@../../../../etc/hosts` in a `CLAUDE.md`. Which line of `instructions.ts` refuses it? What would git itself say if that line weren't there?
4. Why does `context` read from the base commit and not from `ticket.worktree`? Describe a ticket where reading the worktree would let the agent change what the reviewer checks.
5. Step 07 added one member to the core's contract, `session()`. Name another feature that could use it without touching `src/core/` (a house style note per repo, a list of forbidden commands in the prompt…), and say what it would return.
