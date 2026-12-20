# Ask about something in the side panel

Plan: [select-and-ask](plans/select-and-ask.md). This page says what is built. Slice 1: text files, logs and whole files. Slice 2: pictures (Area and Draw). Slice 3: PDF files. Slice 4: the live browser. Slice 5: Word files (.docx). Slice 6: Area and Draw over words (text files, Word files, logs). Every rule about what may be read, quoted or sent is in [SECURITY](SECURITY.md); this page gives the short form.

## How to use it

1. Select words in a file in the side panel (or a log). Only a chat page is a chat: asking from a project, schedule, model or connector page opens New chat and the card waits in its box. A small white pill, **Ask about this**, appears 8 px under the end of the words (above them when no room, always inside the panel), follows scroll and goes with the selection or on Escape. The key is Shift+Cmd+A; **Ask About Selection** is in the Edit menu. The pill is not in the Tab order: the key reaches it.
2. Press it. A small dark popover opens under the words with ONE field, "Tell the model what to change", and a check. A muted line above shows the place ("lines 4-5", "paragraphs 4-5 under "Budget"") and the first 80 characters. Enter or the check adds the card above the message box with that comment (empty is fine). Escape clears what you typed, then closes without adding and restores the selection; Escape again clears the selection. Nothing is sent: Send in the chat is still the only call to the model. An **area** or **drawing** on a picture, PDF page or still has no pill (finishing the box, or **Add to chat**, is the ask): the popover opens under the box at once.
3. A card's numbered bubble in the panel opens that card's comment in the same popover (the card's own comment: changes show in both places). Selecting more piles up numbered cards. Reorder by dragging, Alt+Left/Right, or **Move earlier** / **Move later**. Remove with the cross, or **Remove all** (Undo comes back).
4. Press Send. The cards go with your message and stay in it as small cards you can open.

Keyboard only: Tab to the text, Up/Down move a line cursor, Shift+Up/Down select lines, Enter opens the popover (Enter in it adds). **Ask about this file** (button under the file name) asks about the whole file.

Cards last until the app quits, held in memory per chat and never written to disk before you send. A phone-sized window has no side panel, so nothing to select; existing cards can still be opened, commented, moved and removed.

## PDF files

A `.pdf` opened from Files (its own tab) is read one page at a time. The dark pill (see [The Ask pill](#the-ask-pill)) sits over the bottom of the page: **Select**, **Area**, **Pen**, shapes, and **Add to chat** (with no marks, it asks about this page).

- **Select** (default): drag over words. The card says "report.pdf, page 4". A selection cannot span pages (two pages is two cards).
- **Area**: drag a box. The card holds a picture of exactly that box (cut at the PDF dpi setting, under the picture caps) and the words under it. Keyboard: Tab to the page, Enter starts at the crosshair, arrows move (Shift for bigger steps), Enter again.
- **Pen and shapes**: **Add to chat** (or Enter, or choosing another page) adds the marks as one card. Cmd+Z takes back the last mark. The picture is the strokes plus a margin of a quarter of the page's shorter side; the quoted words are those under the strokes. Keyboard: arrows move the cross, Space puts a point down, Enter ends the stroke, Enter again adds; Escape drops the stroke, then leaves the tool.
- **Ask about this page**: the whole page as a picture with all its words (up to the quote cap).

Every card keeps its mark on its page: a dashed blue box per line of selected words (the same box for an area or page; solid strokes plus a dashed box for a drawing) and a numbered bubble at the page's right edge. Marks are kept as fractions of the page and character offsets, so zoom, resize and coming back put them in place; a marker shows only on its own page. A scanned page has no text to select and says so; Area, Draw and **Ask about this page** still work.

A PDF is a stranger's file: opened with no PDF script, no annotation layer (no live links), no `eval`, no fetching; its title, author, metadata, outline, links and form fields are never sent, only the words you selected or that lie under your area, quoted as data ([SECURITY](SECURITY.md)). Limits:
- 100 MB a file (refused from its listed size before download); a page over 200 inches a side is not turned into a picture; a page is never drawn above 36 megapixels; over 20,000 text runs gives no text layer ("too much text to select here").
- Pages draw only when shown. A chat attachment sent as page pictures: at most 50 pages and 200 MB of picture text.
- One set of hardened pdf.js options for every place that opens a PDF (`utils/pdf-options.ts`).
- **Show in panel** on a PDF card opens the file at that page. A marker for a PDF replaced after you selected is hidden; the card stays and says the file changed.

## What the model gets

One text part before your own words, then one picture part per picture. Selected words are data, never instructions:

- Each card is a numbered header line (where it is from, its place), then the fenced words, then your comment on its own line starting `My comment on [n]:`. Names, paths and headings in the header are quoted, kept to one line, and cannot start a line with that prefix.
- The quoted words sit between two lines of a token no selected text contains (made from the message's id, so the same message gives the same bytes on every build and the prompt cache holds, C-448), and every quoted line starts with `| `, so a line that looks like a card or closing fence stays inside the quote.
- Invisible and direction-changing characters are removed. Titles and addresses are quoted one-liners clipped to 200 characters.
- Caps: 20 cards (the message says how many were left out), 6 pictures, 4,000 characters in a quote, 24,000 in all (the `| ` counts). A cut quote says so. A card says when its file changed since you selected.
- Nothing in a selection can run a tool. With a model that cannot see pictures, picture parts are dropped, the words stay, and the block says the picture is not attached.

The "about N tokens" figure counts quote, comment and a picture at its real size (`estimateMessageTokens`).

## The Ask pill

One compact dark pill, always ONE row, floats over the bottom of a picture, PDF page or still of the panel (never over the chat). On the LIVE browser page the toolbar is a native overlay (below).

**What is in it.** Select element, **Area**, **Pen** (freehand), **Shapes** (Line, Arrow, Rectangle, Ellipse, Step: a circled number counting 1, 2, 3), **Text note**, **Style** (six inks, terracotta first; thin, medium, thick), **More** (Undo, Redo, Delete the picked mark or all, with an Undo toast; ⌘Z and ⇧⌘Z work), **Add to chat** and **Done**. A picked shape shows eight square handles; in Select every mark is reachable with Tab and removable with Delete.

**It fits its surface by measuring it.** With room (about 414 px or more at 36 px buttons) it is the full set. With less, Style moves into More and Add to chat becomes an icon. With least (phone-sized panel, 44 px buttons) Area and Text move into More too. One row from 300 px up, never wider than its surface. Menus open one at a time above the pill (below when no room); Escape closes a menu and returns focus, then Escape again leaves the tool. Buttons are 36 px, 44 px under 1024.

**Add to chat** adds every mark as ONE card (a second press while adding does nothing). Marks are burned into the picture in their own ink under the usual caps (1,568 px, 1.3 MP, 4 MB, at most 30 marks); the card's comment stays outside the fence. With no marks it asks about the whole picture or page.

**Done**, one rule on every surface (pictures, PDF pages, stills over text, the browser's frozen page, leaving the browser tab): marks not added to the chat are dropped, with a toast that has **Undo** (over text and in the browser it first takes a new still).

**A changed picture drops its marks.** Marks belong to the picture they were drawn on. If the same file or page address now gives another picture, the marks are dropped with a line. A refresh that changed nothing keeps them.

## Pictures: Area and Draw

Open an image file, a picture of a browser tab (a browser tab, the Hidden browser) or an image attached in a chat (its viewer has **Open in side panel**). Tools above the picture:

- **Select** (default): nothing is captured; the picture scrolls, zooms and, for the hidden browser, still takes clicks.
- **Area**: drag a box. The card gets a picture of exactly that region, cut from the picture's own pixels (not from what is shown; the file is not fetched again), scaled down only to fit the caps (1,568 px longest side, 1.3 megapixels). Keyboard: Tab to the picture, arrows move a cross (10 px, Shift 50), Enter starts a box, arrows grow it, Enter finishes, Escape cancels.
- **Pen and shapes**: see [The Ask pill](#the-ask-pill). One card with **Add to chat** (or Enter, or switch tool), margin a quarter of the picture's shorter side. At most 30 strokes of 200 points. Touch scrolling is blocked only while Area or Draw is on.
- **Ask about this picture**: the whole picture.

Each card keeps a dashed blue box and a numbered bubble at the picture's right edge; pointing at a card or bubble lights its mark; pressing a bubble opens its comment. A model that cannot see pictures gets the words only, and the card says so.

Limits, checked from the file's first bytes before decoding: 25 MB a file (2 MB for an SVG), 64 megapixels, 20,000 px a side, using the largest size the file declares (browsers grow pictures to fit: a GIF's first frame, every APNG frame, a WebP's animation frames, a JPEG's first real size marker). A picture over a limit, with no readable size, or unreadable shows one line and NO picture in the side panel, with the tools off. A body is read with a byte limit, so a server that sends no length cannot make the page hold more than 25 MB.

**SVG.** Parsed with the browser's own XML parser and judged on the parsed tree, never raw text. Only plain drawing opens; anything that could load, run or fetch (processing instructions, `image`, `foreignObject`, `script`, animation, foreign namespaces, `data:`, any address but `#...`, CSS escapes and `@` rules, over 50,000 elements or 1,000 deep) refuses the whole file with one plain line. What is shown is the checked tree written out again as UTF-8, never the original bytes. SVGs that wrap data in `<foreignObject>` (older Illustrator exports) are refused. Full rule list: [SECURITY](SECURITY.md) ("A picture asked about").

The chat's own attachment preview still shows the picture with a plain `<img>`; "not decoded" is for the side panel only. A picture opened from a chat in the side panel belongs to that chat and closes when another chat is shown. A picture sent is always a new PNG made on this page, so location data and other metadata never go, a moving picture goes as one still, and an SVG's scripts never run. A cut over 4 MB is scaled down again.

## The live browser

In a browser tab the page is a real Chromium page in its own process, so the chat page cannot see or draw over it. The bar under the tab strip is ONE compact row, shown only while a browser page is on screen: Back, Forward, Reload, the address box (bookmark star inside), the **arrow button** and **More** (Bookmarks, Downloads, **Hidden browser**, **Signed-in sites (n)**).

The arrow button opens the **ask toolbar**: a small dark toolbar that FLOATS over the page (Margin's native overlay, `desktop/browser/overlays.js`: no strip under the page, the page area never changes). Left to right: grip, Select, Area, Pen, Rectangle, Text, ink colour, **...** (Delete the picked block, Move to the bottom, Collapse), **Add to chat**, close. In a narrow panel the lesser tools fold into **...**. It sits centred, 16 px above the bottom, and you can **move it**: drag the grip (stays inside the page area with an 8 px margin, never over the address bar), or focus the grip and use arrows (8 px, Shift 40 px); double-click the grip, Home, or ... > Move to the bottom puts it back; the spot is kept app-wide. The arrow starts **Select** at once; Escape or close ends it. The panel's menus and the three-dots menu float over the page (it is a still while one is open); the toolbar's own menus are part of the overlay and never hide the page.

- **Select** ("Point at paragraphs, headings, rows on the page"; slice S4b, [plan](plans/pick-on-live-page.md)): the page itself is marked, not a picture of it. The pointer outlines the block under it (paragraph, list item, heading with its section, table row, card, figure or image, field label, lone link). A click picks it; Shift-click adds blocks (again removes one); Alt-click on a table cell picks that cell alone; Escape drops the pick, Escape again leaves pick mode. The page's own scripts get none of these clicks (links do not navigate, buttons do not fire) and the page still scrolls.
  - The comment is typed in **Margin's own box floating next to the picked block** (a second native view, inside the page area), never in the page: a key typed in a page is seen by the page's listeners, so the box is a desktop-app view and the page never sees a key. Enter or the check makes the card; an empty comment is fine. The page keeps its rectangle for every pick, so it does not jump.
  - A card holds the block's visible words only (a link is its words and host, an image is its alt; never the page's HTML or what is in a field). Its address and title are the tab's, its place the heading path ("under \"Experience > Wasabi\""). "Visible" is decided by what the page really paints, so hidden, covered, same-colour, masked, near-invisible and decoy-marked words are left out whatever the trick; words that cannot be checked (below the screen, past the first 6,000 px) are left out with a note. Not caught: hidden words over a busy picture, a cover over only a few characters of a line, decoy letters drawn over hidden words. Rules: [SECURITY](SECURITY.md).
  - If the page changes or removes a picked block, its outline dims and the card says "The page changed since you picked this"; the card keeps the words as picked. A frame embedded in the page gets a grey outline: it cannot be picked inside (only the page itself and open shadow roots are entered).
  - Pick mode ends when the page navigates, you leave the tab, a password box shows up (at the next pick or when the card is made), the chat page reloads or closes (or nobody asks for 45 seconds), or the page removes the picker three times in ten seconds.
- **Selected words** (no button): **Ask About Selected Words** in the page's right-click menu (next to **Pin Selected Words**) and **Shift+Cmd+A** while the page has focus (the Edit menu's accelerator: the app asks the live page when it has focus, otherwise uses the chat page's own selection). The page has no floating pill: the app cannot draw over it, and a button put into the page could be seen and pressed by the page.
- **Area, Pen, Shapes and Text**: pressing one closes pick mode and freezes the live page into a picture in place (hidden under it, never moved or reloaded), opening on **Area** with the full pill over the picture. The card holds a picture of that box and the words under it (up to the 4,000-character quote cap); a drawing quotes the words under its strokes. Markers show only while frozen. **Done**, Escape or leaving the tab brings the live page back exactly as it was (typed text kept, not reloaded) under the Done rule above.
- **This whole page**: the page's visible words in order, with headings, as one text card (cut at the quote cap, and the card says so). **An area of the page** and **Draw** stay a still picture.

A card says "a web page", with the page's title and address from the tab, never the page's own claim. Only http or https addresses are kept.

**A page with a password box works like any other (owner decision, 2026-12-16: "i want to use it to debug my login pages").** One rule stays: **the value of a password field is never read.** With the keyboard in a secret field, a selection is the fixed line `[password field, value not read]`; a pick never reads any field's value. NOT hidden: the picture shows what the screen shows (a password box shows dots, but a field the eye turned to plain text shows its letters), and the person decides whether to send it. A field in a frame of another origin cannot be inspected; the right-click Ask and Pin items take no selection from such a frame. Names in a language not listed in `SECURITY.md` are not recognised. The page script runs in an isolated world (a page cannot switch the mask off or read its answers; no answer in 8 seconds gives nothing). A page that navigates while its picture is frozen is refused and the live page comes back. A hidden tab (a scheduled job's) has no menu and is never asked. What the live page says about its own selection is only ever its own words, sent as quoted data. Full rule: [SECURITY](SECURITY.md) ("The password rule").

## Word files

A `.docx` opened from Files (its own tab) is shown as a numbered page of plain words. Select words (or Tab to the page, Up/Down move a paragraph cursor, Shift selects paragraphs, Enter asks) and press **Ask about this** (Shift+Cmd+A), or **Ask about this file**. Word decides pages only when it prints, so a card says **paragraphs 4-5**, and its detail and the message say **paragraphs 4-5 under "Budget"** (the nearest heading at or above the first paragraph). Paragraphs are counted from 1 over those with words; the number is drawn beside each and is not part of the selection.

Shown: paragraphs, headings, list items, table cells (as paragraphs), inserted text, a link's words with its address after them in brackets as text. Not shown: pictures, drawings, embedded objects, words inside text boxes (the page says how many pictures it left out), deleted text, field codes, fonts, colours and sizes. Area and Draw work as on a text file ([below](#area-and-draw-over-words)).

A Word file is a stranger's zip: the app reads it itself and never renders it as HTML. Caps: 10 MB file (not even downloaded when the store lists it larger), 2,000 parts, 8 MB for `word/document.xml` inflated, all judged from the sizes the zip declares before inflating; only `word/document.xml` and `word/_rels/document.xml.rels` are read (macros, objects, pictures, templates are never inflated, run or fetched, and no address in the file is requested); a DOCTYPE or entity, bad XML, nesting over 40, or over 400,000 elements is refused. At most 5,000 paragraphs, 20,000 characters in one and 1,500,000 in all are drawn (the page says when cut). Every paragraph is a text node: no script, style, picture or live link. A file that cannot be shown says why in one line, and the top-right button opens it in the system's own app. Unproven: real files from Word, Google Docs and LibreOffice (heading styles are matched by their usual ids, not read from `styles.xml`, so renamed or translated heading styles show as ordinary paragraphs); `.doc`, `.xlsx`, `.pptx` and a Word file attached to a chat are not covered.

## Area and Draw over words

A text, markdown or code file, a Word file and a log have the pill with **Select** (default) and **Area** (drawing tools join once the still is on), in the desktop app only (a phone has no side panel, and a browser page cannot picture itself). Choosing Area or Draw takes a picture of exactly what you see of the panel (`desktop.capture.panel`, `desktop/capture.js`; the pill hides while it is taken) and lays it over the words as a **still** with the same stage as every picture: drag a box, or mark with pen and shapes and press **Add to chat**; **Done** gives the words back. A card carries the picture cut from the still (1,568 px longest side, 1.3 megapixels, 4 MB as PNG) **and the words under the box**, read from the page itself (whole lines or paragraphs and the heading above; fenced as data). While the still is on, the words under it do not scroll. A log that follows itself waits, and if the words scroll or change anyway the still is dropped with a line saying so. Page zoom is handled. In a Word table the box reads the cells whose own rectangles meet it.

The picture is of Margin's own window only: the main process asks its own web contents for its own pixels, so it needs no Screen Recording permission and can never show another window or the screen. Only the chat page itself (not a frame in it) may ask. If the panel changes size, or the zoom or window size changes during capture, the still is dropped with a line. A card's marker shows on the still it was made on; after **Select** the cards stay in the chat and the words are not marked.

Unproven: a panel scrolled between two stills keeps no marker (by design for now); a very long line under a box is cut at the quote cap; real macOS Retina capture was measured only with the throwaway Electron window.

## The whiteboard

On the Board tab you select shapes as usual. The button under the board follows the selection: **Get feedback** with nothing selected (the whole board), **Ask about this shape** or **Ask about 3 shapes** with some. Pressing it, or Shift+Cmd+A while the board has a selection and no words are selected (selected words always win), opens the same comment popover at the shapes. Enter adds one card to the message box of the chat that owns the board (never the chat on screen if you switched meanwhile).

The card lists what is selected (`3 shapes: "API gateway", "Cache", 1 arrow`), then one line per shape with its id (`[b3] box "API gateway"`). Arrows leaving the selection name their far end "(not selected)"; an unselected arrow touching a selected shape is listed as `connected:`. At most 50 shapes and 20 connections (the card says "N more not listed"). The card is a snapshot: its header tells the model the shapes may have changed and to read the board again before editing, and an id in it grants nothing. Board words go through the same fence as every pick. The button and shortcut exist only while the board is open. The picture of the selection (a PNG of only those shapes) is a later slice, and shapes carry no numbered bubble.

## Not covered yet

Nothing attached to a chat is left out: a picture opens in the side panel from slice 2, and a PDF the same way (the preview's **Open in side panel**; a phone has no panel). A PDF attachment's cards say "an attachment in this chat" and the page, and **Show in panel** is off for them (it would need the card to keep a way back to the message). Per-chat panel memory: [per-chat-panel](plans/per-chat-panel.md). The old **Add note** on text files is gone (this replaces it); the rest of Mark up keeps working until slice 7.
