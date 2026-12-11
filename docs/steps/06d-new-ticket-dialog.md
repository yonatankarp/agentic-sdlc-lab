# Step 06d: the new-ticket dialog

The page is the board. Creating a ticket happens in a dialog that the **New ticket** button opens: repository, title, kind of ticket and its form, models, Spec first, Create.

- **Esc**, **✕** or a click on the dimmed board closes it. What you typed stays until a ticket is created, so closing it by accident loses nothing.
- Opening it puts the cursor in the form's first field.
- **Create** closes it and opens the new ticket's drawer.

## How

It's the browser's own `<dialog>` element. `dialog.showModal()` puts it above the page, dims everything behind it (`::backdrop`), keeps keyboard focus inside it, and closes it on Esc. No library and no focus-trap code. A Kotlin comparison would be a Compose `Dialog` whose dismiss-on-back you get for free.

The one thing `<dialog>` doesn't do by itself is close on a backdrop click. The form fills the whole dialog, so a click whose target is the `<dialog>` element itself can only have landed on the backdrop:

```js
dialog.onclick = (e) => e.target === dialog && dialog.close();
```

What changed is only the new-ticket feature's own files, the point of [06c](06c-slices.md):

| Piece | Where |
|---|---|
| The button and the dialog around the form | `public/index.html` |
| Open, close, focus, close on Create | `public/js/forms.js` |
| The dialog's layout: the form scrolls, the footer stays | `public/css/new-ticket.css` |

## Try it yourself

1. Add a keyboard shortcut: `n` opens the dialog, unless you're typing in a field (check `e.target`).
2. Ask before closing a dialog with unsent text in it: listen for the dialog's `cancel` event (Esc) and call `e.preventDefault()` when you want it to stay open.
