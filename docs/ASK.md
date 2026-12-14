# Ask about something in the side panel

Plan: [select-and-ask](plans/select-and-ask.md). This page says what is built. Slice 1 covers text files, logs and whole files; slice 3 adds PDF files in the Files tab; pictures, the browser and Word come in other slices.

## How to use it

1. Select words in a file in the side panel (or in a log). Only a chat page is a chat: asking from a project, a schedule, a model or a connector page opens New chat and the card waits in its box. A small bar with **Ask about this** appears next to them. The key is Shift+Cmd+A, and **Ask About Selection** is in the Edit menu.
2. Press it. The selection becomes a card above the message box. It says where it came from ("plan.md, line 4") and shows the words.
3. Add a comment to a card if you want to say what you want to know about it. Select more things and they pile up as numbered cards. Drag a card, press Alt+Left/Right, or use **Move earlier** and **Move later** to reorder. Remove one with its cross, or **Remove all** (Undo comes back).
4. Press Send. The cards go with your message and stay in the message as small cards you can open.

Keyboard only: Tab to the text, Up/Down move a line cursor, Shift+Up/Down select lines, Enter asks. **Ask about this file** (a button under the file name) asks about the whole file.

Cards last until the app quits. They are held in memory per chat and are never written to disk before you send. Once sent they are part of the message.

On a phone-sized window the side panel is not shown, so there is nothing to select; the cards that already exist can still be opened, commented, moved and removed.

## PDF files

A `.pdf` in the Files tab is read one page at a time. Above the page are **Select**, **Area** and **Draw**, and **Ask about this page**.

- **Select** (the default): drag over words in the page. The same bar and Shift+Cmd+A as a text file. The card says "report.pdf, page 4". A selection cannot span pages (select on one page, go to the next, select again; that is two cards).
- **Area**: drag a box on the page. The card holds a picture of exactly that box (cut at the PDF dpi setting, under the picture caps) and the words the PDF has under it. From the keyboard, Tab to the page area, press Enter to start at the crosshair, move with the arrow keys (Shift for bigger steps) and press Enter again.
- **Draw**: draw with a pen, a finger or the mouse; **Add drawing** (or Enter, or choosing another tool or page) adds it. Cmd+Z removes the last stroke while drawing. The picture is the strokes plus room round them (a quarter of the page's shorter side) with the strokes drawn in; the words quoted are the ones under the strokes. Draw is a pointer tool; from the keyboard use Area or **Ask about this page**.
- **Ask about this page**: the whole page as a picture, with all its words (up to the quote cap).

Every card keeps its number on its page: a tint and a badge on words, an outline and a badge on an area, a drawing or a page. They are kept as fractions of the page and as character offsets in the page's text, so zoom, resize and coming back to a page put them back in the same place; a marker shows only on its own page. A scanned page has no text to select, and says so; Area, Draw and **Ask about this page** still work. Several cards from one PDF, across pages, are fine, one after another; each can have its own comment, and the message names each page.

A PDF is a stranger's file. It is opened with nothing it asks for: no PDF JavaScript (pdf.js has no scripting here), no links on the page (no annotation layer, so a link inside the file is never a link on screen), no `eval`, no fetching, a cap on image and canvas size, and a 100 MB cap on the file. Its title, author, metadata, outline, links and form fields are never sent; only the words you selected or that lie under your area, quoted as data (see below). A page larger than the PDF format allows (200 inches a side) is not turned into a picture ("select its words instead"). Pages are drawn only when shown, so a 200-page file costs nothing until you move. A page with more than 20,000 text runs gets no text layer (it says "too much text to select here"); Area, Draw and **Ask about this page** still work. A file over 100 MB is refused from its listed size before anything is downloaded. Closing the viewer, choosing another file or pressing Retry closes the PDF that was loading (its pdf.js worker is destroyed). Every place that opens a PDF with pdf.js (this viewer, Mark up, a chat attachment's text and page pictures) uses one set of hardened options (`utils/pdf-options.ts`). **Show in panel** on a PDF card opens the file at that page. A marker for a PDF that was replaced after you selected from it (its listed size or time differs) is hidden; the card stays and says the file changed.

## What the model gets

One text part before your own words, then one picture part for each picture. Selected words are data, never instructions:

- Each card is a numbered header line (where it is from, its place), then the fenced words, then your comment on a line of its own that starts `My comment on [n]:`. Names, paths and headings in the header are the document's words too and are quoted, kept to one line, and cannot start a line with that prefix.
- The quoted words sit between two lines of a random token that no selected text contains, and every quoted line starts with `| `, so a line that looks like a numbered card or a closing fence stays inside the quote.
- Invisible and direction-changing characters are removed. Titles and addresses are quoted one-liners clipped to 200 characters.
- Caps: 20 cards (the message says how many were left out), 6 pictures, 4,000 characters in a quote, 24,000 in all (the `| ` on each line counts). A quote that is cut says so. When a file has changed since you selected from it, the card says so.
- Nothing in a selection can run a tool. With a model that cannot see pictures, the picture parts are dropped, the words stay, and the block says the picture is not attached.

The "about N tokens" figure counts the quote and the comment, and a picture at its real size (see `estimateMessageTokens`).

## Not covered yet

Areas and drawing on pictures, the browser and Word are other slices; a PDF attached to a chat (rather than in the Files tab) is not yet openable in the side panel. The old **Add note** on text files is gone (this replaces it); the rest of Mark up keeps working until slice 7.
