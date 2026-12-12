# Checks

## What it does

After each build, the check command you approved in the plan runs in [Anthropic's sandbox runtime](https://github.com/anthropics/sandbox-runtime).

## When it happens

After the build, and again after each fix.

## What you see and do

If the check fails, the agent gets the output and fixes it, up to `MAX_FIX_ROUNDS` times; then the ticket waits for you ("Checks failed"). A check that runs longer than `CHECK_TIMEOUT_MIN` minutes fails.

**Network.** None by default. `VERIFY_ALLOWED_DOMAINS` is a comma-separated list of hosts checks may reach (wildcards allowed); no hosts means no network. For npm: `registry.npmjs.org`. For Maven: `repo.maven.apache.org`. For a Gradle project from a cold cache:

```
services.gradle.org,downloads.gradle.org,plugins.gradle.org,repo.maven.apache.org,github.com,*.githubusercontent.com
```

A failed check's output ends with the sandbox's list of denied hosts, so you can tell a sandbox rule from a bug.

## Settings

`VERIFY_ALLOWED_DOMAINS`, `MAX_FIX_ROUNDS`, `CHECK_TIMEOUT_MIN`. See [Configuration](configuration.md).

How this was designed: [step 03](../design-notes/steps/03-verify.md).
