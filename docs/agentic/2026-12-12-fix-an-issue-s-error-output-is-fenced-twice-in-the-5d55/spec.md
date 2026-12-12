# Spec: Fix: an issue's Error output is fenced twice in the ticket

| | |
|---|---|
| Ticket | `t-mxkcwwdx-5d55` |
| State | approved |
| Versions | 1 |

## Spec

## Problem
When someone starts a ticket from a GitHub issue filed through the Bug form, the "Error output" answer shows up in the ticket's request inside two code blocks. GitHub already puts a code fence around any form field with `render` set. The New ticket dialog copies that fence into the field, and the request fences it again. The request ends up messy and hard to read, and it no longer looks like a ticket where the user typed the same text into the dialog.

## Requirements
R1. When the New ticket dialog is filled in from an issue form, the code fence that GitHub adds around a field's text is removed before the text goes into the field. This happens only for fields that the chosen form marks with `render`. The field then holds the plain text, the same as if the user had typed it.

R2. A `render` field's text counts as GitHub's fence only when the whole text (ignoring whitespace at the start and end) is one fenced block:
- an opening fence line made of three or more backticks, followed by any info string (such as `text` or `shell`) or none,
- the content,
- a closing fence line that uses the same character, is at least as long as the opening fence, and is the last line.

Only the outer fence lines are removed. The content between them is kept exactly, including any backticks or fences inside it.

R3. If a `render` field's text is not exactly one outer fenced block, it goes into the field unchanged. This covers plain unfenced text, text before or after a fence, several separate blocks, and an opening fence with no matching close.

R4. Fields without `render` (inputs, plain textareas, dropdowns, checkboxes) are filled exactly as they are today, even when their text contains or is wrapped in a fence.

R5. If the fence wraps nothing (only the fence lines), the field is left empty. GitHub's "_No response_" placeholder still leaves the field empty, as it does today.

R6. The request built from the answers stays as it is today. A `render` field's answer, whether typed or prefilled, is wrapped in exactly one code block. Any fence the user typed into the field on purpose is kept and wrapped like the rest of the answer.

R7. Issues that are not issue forms, or that don't match any form, still prefill the free-text Blank form unchanged.

R8. The `shortcut:` comment about this double fence in the dialog's prefill code is removed once the fix is in place.

## Acceptance criteria
AC1. Given a Bug-form issue whose "Error output" section is ```` ```text ````, then `TypeError: x is undefined`, then ```` ``` ```` (one line each), when the user starts a ticket from it, then the dialog's Error output field holds exactly `TypeError: x is undefined`. After the ticket is created, its request shows that text in exactly one code block.

AC2. Given the same issue, the created ticket's request is identical to the one you get by picking the Bug form by hand and typing the same answers, with `TypeError: x is undefined` as the Error output.

AC3. Given a `render` field whose section text is ```` ```shell ````, then `` echo ```hi``` ``, then ```` ``` ````, when prefilled, the field holds `` echo ```hi``` ``. The inner backticks are kept.

AC4. Given a `render` field whose section text is `see below` followed by a fenced block, when prefilled, the field holds that whole text unchanged.

AC5. Given a `render` field whose section text is plain text with no fence, when prefilled, the field holds it unchanged.

AC6. Given a `render` field whose section text starts with ```` ```text ```` but has no closing fence, when prefilled, the field holds it unchanged.

AC7. Given a Bug-form issue where "What happens" (a field without `render`) is wrapped in a fence, when prefilled, that field keeps the fence.

AC8. Given a `render` field whose section is `_No response_`, or only ```` ```text ```` followed by ```` ``` ````, when prefilled, the field is empty.

AC9. Given the user types ```` ```js ````, then `a()`, then ```` ``` ```` into a `render` field by hand, when the ticket is created, the request shows that text, fence included, inside one outer code block, as it does today.

AC10. Given an issue that is not an issue form, when the user starts from it, the Blank form's text field is filled exactly as it is today.

AC11. The `shortcut:` comment about the double fence no longer appears in the dialog's form code.

## Non-goals
- Changing how the request is built from answers. Requests from the dialog keep fencing `render` fields, and the fix does not go there.
- Removing fences that a user or issue author wrote in fields without `render`.
- Re-processing tickets that were already created with a double fence.
- Handling fences other than the single outer block GitHub adds, such as tilde fences or indented code blocks, in `render` fields.

## Open questions
None
