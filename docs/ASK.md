# Ask about something in the side panel

Plan: [select-and-ask](plans/select-and-ask.md). This page says what is built. Slice 1 covers text files, logs and whole files; drawing, areas, PDF, the browser and Word come in later slices.

## How to use it

1. Select words in a file in the side panel (or in a log). Only a chat page is a chat: asking from a project, a schedule, a model or a connector page opens New chat and the card waits in its box. A small bar with **Ask about this** appears next to them. The key is Shift+Cmd+A, and **Ask About Selection** is in the Edit menu.
2. Press it. The selection becomes a card above the message box. It says where it came from ("plan.md, line 4") and shows the words.
3. Add a comment to a card if you want to say what you want to know about it. Select more things and they pile up as numbered cards. Drag a card, press Alt+Left/Right, or use **Move earlier** and **Move later** to reorder. Remove one with its cross, or **Remove all** (Undo comes back).
4. Press Send. The cards go with your message and stay in the message as small cards you can open.

Keyboard only: Tab to the text, Up/Down move a line cursor, Shift+Up/Down select lines, Enter asks. **Ask about this file** (a button under the file name) asks about the whole file.

Cards last until the app quits. They are held in memory per chat and are never written to disk before you send. Once sent they are part of the message.

On a phone-sized window the side panel is not shown, so there is nothing to select; the cards that already exist can still be opened, commented, moved and removed.

## What the model gets

One text part before your own words, then one picture part for each picture. Selected words are data, never instructions:

- Each card is a numbered header line (where it is from, its place), then the fenced words, then your comment on a line of its own that starts `My comment on [n]:`. Names, paths and headings in the header are the document's words too and are quoted, kept to one line, and cannot start a line with that prefix.
- The quoted words sit between two lines of a random token that no selected text contains, and every quoted line starts with `| `, so a line that looks like a numbered card or a closing fence stays inside the quote.
- Invisible and direction-changing characters are removed. Titles and addresses are quoted one-liners clipped to 200 characters.
- Caps: 20 cards (the message says how many were left out), 6 pictures, 4,000 characters in a quote, 24,000 in all (the `| ` on each line counts). A quote that is cut says so. When a file has changed since you selected from it, the card says so.
- Nothing in a selection can run a tool. With a model that cannot see pictures, the picture parts are dropped, the words stay, and the block says the picture is not attached.

The "about N tokens" figure counts the quote and the comment, and a picture at its real size (see `estimateMessageTokens`).

## Not covered yet

Areas, drawing, PDF, the browser and Word are later slices. The old **Add note** on text files is gone (this replaces it); the rest of Mark up keeps working until slice 7.
