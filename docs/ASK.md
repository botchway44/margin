# Ask about something in the side panel

Plan: [select-and-ask](plans/select-and-ask.md). This page says what is built. Slice 1 covers text files, logs and whole files; slice 2 adds pictures (Area and Draw); PDF, the browser and Word come in later slices.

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

## Pictures: Area and Draw

Open an image file, a picture of a browser tab (Browser tab, Hidden browser) or an image attached in a chat (its viewer has **Open in side panel**). Above the picture are three tools, each an icon and a word:

- **Select** (the default): nothing is captured. The picture scrolls, zooms and, for the hidden browser, still takes clicks.
- **Area**: drag a box. It becomes a card with a picture of exactly that region, cut from the picture's own pixels (not from what is shown, and the file is not fetched again), scaled down only to fit the caps (1,568 px longest side, 1.3 megapixels). Keyboard: Tab to the picture, arrows move a cross (10 px, Shift 50), Enter starts a box, arrows grow it, Enter finishes, Escape cancels.
- **Draw**: draw strokes with a mouse, finger or pen, then **Add drawing** (or Enter, or switch tool). The card's picture is the strokes with a margin of a quarter of the picture's shorter side, strokes burned in. Cmd+Z or **Undo** takes back a stroke, Escape or **Cancel** throws the drawing away. At most 30 strokes of 200 points. Touch scrolling is only blocked while Area or Draw is on.
- **Ask about this picture** adds the whole picture.

Each card keeps a number and an outline (a drawing: its strokes) on the picture. Pointing at a card lights its marker; pressing a number opens its card. Cards are reordered and removed in the chat as before, and the numbers follow at once. A model that cannot see pictures gets the words only: the card says "This model can't see pictures. Only the words go." and the block says the picture is not attached.

Limits, checked from the file's first bytes before the picture is decoded: 25 MB a file (2 MB for an SVG), 64 megapixels, 20,000 px a side. For a moving or layered picture the check takes the largest size the file itself declares (a GIF's first frame and its offset, an APNG's frame, a WebP's animation frames, an SVG's width, height, viewBox and any picture embedded in it), because the browser grows the picture to fit them. A picture over a limit, a file with no readable size, or one the browser then cannot read shows one line and NO picture at all (nothing is given to the browser to decode), with the tools off. A body is read with a byte limit, so a server that sends no length cannot make the page hold more than 25 MB. The cut checks the size the browser really decoded too. A picture sent is always a new PNG made on this page, so location data and other metadata in the file never go, a moving picture goes as one still, and an SVG is only ever shown as an image (its scripts do not run). A cut over 4 MB is scaled down again.

## Not covered yet

PDF, the browser's live page and Word are later slices; Area and Draw on text files too. The old **Add note** on text files is gone (this replaces it); the rest of Mark up keeps working until slice 7.
