# Review

## What it does

A reviewer agent with fresh context checks the diff against the spec and plan.

## When it happens

After the checks pass.

## What you see and do

It writes `review.md`. Blocking findings go back to the build, up to `MAX_REVIEW_ROUNDS` times; then the ticket waits for you. A fix run that changes a file matching `TEST_PATTERNS` asks you first.

## Settings

`MAX_REVIEW_ROUNDS`, `TEST_PATTERNS`, `TIER_REVIEW`.
