# Step 06e: a design pass

The page was a debugging tool. Now it's a place to make decisions. This step started with a design critique: what draws the eye first, whether you can do the job, hierarchy, consistency and accessibility. The biggest finding: the one thing you open the lab for, *what needs me, and what exactly?*, looked the same as everything else.

The direction is Apple's Human Interface Guidelines:
- the system font and grouped backgrounds;
- surfaces with soft shadows instead of borders;
- colour reserved for status;
- segmented controls, and a sheet for the new-ticket dialog.

## What changed

- **Every status has a label and a tone.** The status table (`src/statuses.ts`) now says what the page calls each status ("Approve spec", "Checks failed", "PR open"), its colour, and where it puts the ticket in spec → plan → build → review → ship. So cards, the drawer and the Debug timeline all use the same words, and no file keeps its own list.
- **The board:**
  - A translucent toolbar.
  - Columns with counts; Needs you is highlighted.
  - "Nothing here" in empty columns.
  - Cards with a status pill, the title, a progress bar of the five steps, the repo, age and cost.
- **The drawer is wider (640px)**, and the board scrolls sideways under it instead of squeezing to unreadable columns.
- **The decision comes first.** A card that waits for you (a spec, a plan, a command to approve, a question) is pinned above the conversation, and its buttons stay in view however long the spec is. When the ticket waits on a failure, a line says what you can do.
- **The conversation:**
  - Agent text is plain.
  - Your messages are tinted bubbles, rendered as Markdown like the agent's.
  - Tool calls are compact rows.
  - Results, checks and reviews are cards with a coloured edge.
- **Smaller things:**
  - Cancel is styled as a destructive action, apart from ✕.
  - The disabled follow-up box says why it's off.
  - Streamed text is hidden from screen readers; the finished message is read once.

## How the drawer knows what to pin

The drawer still knows nothing about specs or requests (06c's registries). A card renderer that waits for you adds the class `decision` to its element, and the drawer moves any element with that class into the pinned area. That's a contract by convention: a marker the renderer sets, rather than a method it implements. In Kotlin terms, it's closer to an annotation the framework looks for than to an interface.

## Design tokens

`public/css/base.css` defines everything the feature CSS uses:
- a type scale (11 / 12 / 13 / 15 / 20);
- spacing (4 / 8 / 12 / 16 / 24);
- radii;
- surfaces, labels, and six status tones, in light and dark.

Text colours are the accessible variants: secondary text is `#6e6e73`, not Apple's translucent grey, which fails 4.5:1 at 12px. White button text sits on `#0071e3`, not `#007aff`, for the same reason. A feature's CSS uses the tokens, never raw colours.

## Try it yourself

1. Add a tone for `shipping` that differs from `running`, without touching any CSS selector except the new `.tone-…` line.
2. Make the progress bar a real control: give each step a title with when it was reached (the Debug timeline has the data).
3. Run the page through a contrast checker in both themes. Which token is closest to failing?
