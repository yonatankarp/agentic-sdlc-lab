# Intent forms

## What it does

A new ticket starts from a form, like a GitHub issue, so the agent gets a structured intent.

## When it happens

In the New ticket dialog, after you pick a repository.

## What you see and do

- Built in: **Feature** and **Bug**, written in GitHub's issue-form YAML.
- **Blank** gives one free-text Intent field.
- A repo can provide its own forms as `docs/agentic/templates/*.yml`; they replace or add to the built-ins when that repo is picked.

## Settings

None.
