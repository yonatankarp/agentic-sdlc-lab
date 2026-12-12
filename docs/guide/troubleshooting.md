# Troubleshooting

## What it does

Fixes for common problems.

## When it happens

When something doesn't work.

## What you see and do

- **Lost the token:** delete `<DATA_DIR>/token-hash` (the startup line prints the path) and restart; a new link is printed.
- **Missing sandbox prerequisites:** the server says what is missing and doesn't start. See [Getting started](getting-started.md). On Ubuntu 24.04 also run `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`.

## Settings

`DATA_DIR` decides where the token's hash lives.
