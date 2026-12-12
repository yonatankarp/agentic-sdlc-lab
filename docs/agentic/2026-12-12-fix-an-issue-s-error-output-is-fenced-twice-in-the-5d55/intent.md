# Intent: Fix: an issue's Error output is fenced twice in the ticket

| | |
|---|---|
| Ticket | `t-mxkcwwdx-5d55` |
| Created | 2026-12-12 11:54:01 UTC |
| Branch | `agent/fix-an-issue-s-error-output-is-fenced-twice-in-the-5d55` |
| Models | spec: strong (high), opus, plan: strong (high), opus, build: balanced (medium), sonnet, review: strong (high), opus |

## What happens

When a ticket starts from a GitHub issue that was filed through the Bug form, the "Error output" answer ends up in two code blocks in the ticket's request. GitHub already wraps a `render: text` field in a fenced block. The dialog copies that text, fence and all, into the field, and the server's `renderAnswers` fences it again.

## What should happen

The request has the error output in one code block, the same as when you type it into the dialog yourself.

## Steps to reproduce

1. File an issue with the Bug form and paste something into "Error output".
2. In the lab, open New ticket, pick this repo, and start from that issue.
3. The Error output field holds the text with GitHub's ```` ```text ```` fence around it; create the ticket and its request shows it fenced twice.

## How often

Always

## Constraints

Fix it where the issue's sections are read (`formSections` in `src/features/issues/github.ts`, or the dialog's prefill), not in `renderAnswers`: a fence someone types into the dialog on purpose must stay. Remove the `shortcut:` comment in `public/js/features/tickets/forms.js` once fixed.

From GitHub issue yonatankarp/agentic-sdlc-lab#26: Fix: an issue's Error output is fenced twice in the ticket
https://github.com/yonatankarp/agentic-sdlc-lab/issues/26
