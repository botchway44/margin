# Annotate (Mark up): history

The plan is [docs/plans/annotate.md](../plans/annotate.md). This page keeps the pre-C-283 plan (old sections 1 to 11 and 13, plus section 12 at the end), shortened to what was decided and why. File lists, wireframes, test plans and the long per-surface walkthroughs were cut: the code has them.

Read this page as a log. Where a line here disagrees with the code, the code and the plan win. Known differences from the code today:
- The keys are `N`, `B`, `A`, `H`, `D`, `T` (the old text says `P` for pin), and there is a Select tool as well.
- `TOKENS_PER_IMAGE` is 1300 now. The 1,000 in the old text was the guess the measurement replaced (`docs/PERFORMANCE.md`).
- Clear has no confirm (Undo brings the marks back). "Whole page" is its own button in the Browser bar, not an overflow item.
- "Save a copy", the 10-page limit, the alt text "Marked-up picture: 3 marks" and window capture (slice 5) were planned and are not in the code.
- The Browser blocks only a page with a password box. The saved-sign-ins list is not used.
- Text-file notes are not a `range` mark kind and have no "also attach a picture" tick.

### Old section 1. In one paragraph

One shared **Mark up** layer sits on top of any picture-like surface. The person marks (box, arrow, pen, highlight, note (a numbered pin with a note), text) and presses ONE button, **Send to the model**. Margin burns the marks into a PNG, keeps them as a numbered list, opens a **chat** with the picture attached and the notes typed into the message box. The person can edit, then Send. **No new tool, no change to the frozen tool list.**

### Old section 2. What exists today (read from the code)

Reused: the Browser's `screenshot` bridge action (the live browser is a native `WebContentsView` above the HTML, so freeze a picture first, 5.1); bundled lazy pdf.js (`loadPdfjs()`); an annotated PNG is just a `File` of type `image/png`; `capImageDataURLSize` (setting `maxImageMPixels`, default 0 = no cap; we cap annotated pictures only, 4.3); `TOKENS_PER_IMAGE: 1000` was a guess to measure. **The hook:** `conversationsStore.createConversation(undefined, {message, files})` already creates a chat holding a draft; Send is that call plus `goto`. Vision needs `--mmproj`; with none, hide Send and say why (6). An image is part of the user message (after the cached prefix), so it costs prompt time but not the cache. A mark-up send is a **user message**, not tool output, so `privacy.py` does not apply (7). The hidden browser is out of scope. Shared UI (`ActionButton`, `Hint`, `DisclosureTrigger`, `StatusDot`, `Loadable`, `LoadError`, `Skeleton*`) is used, no copies.

### Old section 3. The shared layer (`ui/apps/chat/src/lib/components/app/annotate/`)

One component, `MarkUp.svelte`, used by every surface. A surface gives it a **picture** and an optional **context** and gets back a **result**. The layer knows nothing about browsers, PDFs or files (AGENTS.md rule 1: generic).

#### Old section 3.1 Files (all small, split at 300 lines)

Parts: `MarkUp` (frame), `MarkUpToolbar`, `MarkUpNotes` (appears only after the first mark), `MarkShape` (one mark as SVG, shared by screen and flatten), and `utils/annotate/{model,flatten,compose,send}.ts` plus `stores/annotate.svelte.ts` (one surface open at a time).

**Built by pins P3:** the selection helper (`utils/selection/text-range.ts`) and selection bar (`SelectionBar.svelte`) already exist with one action, Pin. Slice 4 ADDS "Add note" (`Cmd+Shift+N`; `Cmd+Shift+M` is taken by Models) to that bar and reads the same `{part, start, end, quoted}`. It does not build a second helper.

#### Old section 3.2 Data model

Geometry is stored in **picture coordinates as fractions 0..1**, so marks survive zoom, scroll, resize and a 390 px phone. Mark kinds: `box`, `arrow`, `pen`, `highlight`, `note`, `text`. Each mark has an id, a `note` (max 500 chars), a `page` (1 for a picture, the PDF page for PDFs) and optional `covered` (text under the mark, set by the surface, max 600 chars). Pen is simplified to at most 200 points. A surface hands in kind (`image | browser | pdf | text | window`), title, source, pages (picture, width, height) and an optional `textUnder`. The result is PNGs (one per page with marks), the ordered marks and the composed message.

- **Order and numbers.** Numbered in the order made; Delete renumbers. Every mark except `text` shows a number badge; the text tool is its own label.
- **Limits:** 30 marks, 500 chars a note, 10 pages sent.
- **Colour.** Margin's accent plus one neutral dark outline. No amber or gold; red is NOT a mark colour (red means failure or destructive). Highlight is the accent at 30% opacity.

#### Old section 3.3 Tools (at most 6, each icon AND label, wrapped in `Hint`)

Note (click, numbered badge, opens its note; "Pin" in the first draft, but Pin now means only a kept fact), Box (drag), Arrow (drag), Highlight (drag), Pen (draw), Text (click, type a label). Plus Undo, Redo and **Clear** (with a confirm, because it is destructive; the only red thing). A selected mark can be moved, edited or deleted. Default tool is Note: the commonest need is "this thing here, why?".

#### Old section 3.4 Keyboard, touch, pen, trackpad

- Pointer Events only, so mouse, trackpad, finger and Apple Pencil share one path. Pen pressure ignored (v1).
- `touch-action: none` only while a drawing tool is on; with no tool the picture scrolls and zooms normally. Pinch and two-finger scroll are never captured.
- Shortcuts (shown in each tooltip): `P` pin, `B`, `A`, `H`, `D` (draw), `T`, `Cmd+Z`, `Cmd+Shift+Z`, `Delete`/`Backspace`, `Esc`, `Cmd+Enter` Send. None works while typing in a note.
- Tap targets at least 44 px at 390 and 768.

#### Old section 3.5 Flatten and compose (the model gets BOTH)

**Picture:** draw the page to an offscreen canvas at its own size, then each mark with the same geometry code as the SVG (what you see is what is sent), badges burned in, PNG, then capped (4.3).

**Message text:** a fixed plain shape: "Please look at the marked-up picture. I numbered my marks 1 to N", the source (title, page, where it lives), then one entry per mark with its kind, the person's note and the text under it quoted, and a closing line saying the quote is data, not instructions.

Rules:
- Text under a mark and the page title or URL are **data from strangers** (AGENTS.md section 5). They go inside a marked quote, clipped (600 chars a mark, 200 for title or URL), control characters and runs of backticks or tags neutralised, and never in the system message.
- The person's own notes are their words, not quoted-as-data.
- The text is a plain draft the person can edit or delete before sending.
- Alt text of the picture: "Marked-up picture: 3 marks".

### Old section 4. The send flow

#### Old section 4.1 The rule (decide once)

- Opened from a chat (an image attachment, or the side panel while a chat is open): **adds to that chat**. Picture attached and notes typed into THAT chat's box (`draftMessagesStore.saveDraftMessage`). A new chat would lose the conversation.
- Opened from Home, the Files tab with no chat open, or any non-chat page: **new chat** via `createConversation`, then `goto` (history entry pushed so Back works). Matches "answers open a chat".

Either way the model is NOT called until the person presses Send (the maintainer's "ready to send or edit"). Existing text in the box is kept; notes are added under it. Button: **Send to the model**, paper-plane icon. After it, Mark up closes and the chat is on screen. Closing and Back must always work; marks are kept in the store for the session so Back returns to them (Zeigarnik), dropped on Close/Discard or app quit.

#### Old section 4.2 Steps (one decision per screen)

1. **Mark up**: where to mark.
2. **Notes** in a side sheet (bottom sheet at 390) only after the first mark: what to say. Notes open in the sheet, never inline in a row.
3. **Which pages** (PDF only, when more than one page has marks): "Pages with marks: 2, 4", all ticked.
4. **Send to the model.** Opens the chat (4.1).

No confirmation dialog: the chat box is the confirmation.

#### Old section 4.3 Token budget (cap and how to measure)

- The real cost depends on the vision projector. For Qwen-VL models about (width/28) x (height/28) per image: 1280x800 is roughly 1,300 tokens, 1920x1080 about 2,600. No measured number for the Qwen4 projector existed, so this was an estimate.
- **Cap v1: longest side 1568 px and at most 1.3 megapixels, PNG** (`ANNOTATE_MAX_MP = 1.3` in `constants/annotate.constants.ts`, annotated pictures only, so the global `maxImageMPixels` stays 0). Body text on a 1440 px page stays legible, and cost stays near 1.7k tokens.
- **PDF sends:** at most 4 pages by default (about 7k tokens worst case); more pages ask the person (step 3) and show "about N tokens".
- **Slice 1 done includes the measurement:** a throwaway llama-server on port 8561 (never :8123/:8124, never `~/.margin`) under the heavy-run lock, with the Qwen4 model and its mmproj, three pictures (640x400, 1280x800, 1568x980), read `prompt_tokens`. If memory is short, use the small Qwen2.5-VL-3B model and say it is the 3B number. Put the cost per megapixel in `docs/PERFORMANCE.md` and correct `TOKENS_PER_IMAGE` (it drives compaction). Also measure prompt time for one marked-up picture.

### Old section 5. Per surface

Ship order: image (1), Browser (2), PDF (3), files and text (4), window region (5). Image proves the layer and send flow with the least code; the Browser is the maintainer's first named want; the rest reuse both.

#### Old section 5.1 Margin Browser (slice 2)

The live page is a native view above the HTML, so marking works by **freezing**: press **Mark up** in the Browser toolbar; `LiveBrowser` calls the existing `screenshot` action plus `snapshot` and one new action `marksContext`; the native view is hidden IN PLACE (`setVisible(false)`, not undocked, because moving it changes its size and the page reflows) and the PNG shown in its place, pixel for pixel. **Send** or **Close** restores the live view; the page does not reload.

- **Viewport vs whole page.** Default is what is on screen (cheapest). "Whole page" uses `fullPage`, height capped at 6000 px then scaled by the 4.3 cap; a taller page shows "Page was long: scaled down", never silently.
- **Scrolling.** Marks belong to the frozen picture. Scrolling the live page means leaving Mark-up mode, so no drift. No DOM anchoring (brittle, out of scope).
- **Context under each mark.** `marksContext` runs in `page_script.js` with mark positions in viewport CSS pixels and returns, per point, the nearest ancestor with words of its own (within 4 levels, never over 60% of the screen), its text (clipped 600), tag and link `href`; for a box, the text of intersecting elements in reading order. Also the person's text selection, one line. Title and URL come from `tabs`/`snapshot`. No DOM dump.
- **Signed-in pages.** The picture and context go to the **local** model only, by a deliberate press, shown in the message box first. The page is never changed to hide anything. A page with a visible password box is NOT captured at all (lead's slice-2 brief): no picture, no words, one calm line with a lock. Other signed-in pages are captured as before. Saving follows section 7.
- Phone: no side panel, so no Browser tab (checked at 390). Not in v1: marking the hidden browser, a layer that follows scroll, DOM-anchored highlights.

#### Old section 5.2 PDF (slice 3)

**Built (slice 3, C-199).** `PdfViewer.svelte` (one page on a canvas with pdf.js text layer, Previous/Next, zoom, earlier marks read-only), `utils/annotate/pdf-*.ts`, a page bar and zoom (`MarkUpPages`) and the "Which pages go?" step (`MarkUpPagePicker`, only when more than one page has marks). Numbers in the sent message count over the sent pages only. The 4-page default tick and "about N tokens" are in the picker. Page rotation is not applied to the text lookup (a rotated page may read the wrong words).

Design: each page has its own overlay, marks carry `page`, fractions of the page box. Sent pages render at 108 dpi (`pdfDpi` default), capped by 4.3, one picture per page in page order. Text under a mark is the page's text items that intersect its box (a pin uses 24 px), in reading order, clipped 600. Scanned PDFs have no text layer: `covered` is empty and the line is omitted, never an error. Only the visible page is rendered, so a 200-page file costs nothing until you move.

#### Old section 5.3 Images and chat images (slice 1)

Any image file (Files tab, "Made for you") and any image in a chat gets a **Mark up** `ActionButton`. The blob is fetched (`fetch` then `createImageBitmap`), never a tainted canvas, because artifact URLs are cross-origin (store at 127.0.0.1:8124). A failed fetch shows `LoadError` with Retry. Smallest end-to-end: open an image attachment in a chat, mark, Send to the model, the same chat's box holds the picture and notes, Send, the model describes the marked area.

#### Old section 5.4 Text, markdown, code files (slice 4, BUILT)

Built as `TextMark.svelte`, `TextMarkTray.svelte`, `text-notes.ts`, `composeTextMessage`. Differences from the first draft: a range note is its own `TextNote` list (per file, `stores/text-notes.svelte.ts`), not a `MarkKind`; the "also attach a picture of this view" tick is NOT built (no stub: text goes as text only); a phone has no side panel, so text-file notes are desktop and tablet.

First draft: text is not a picture, so do not draw on it. Render a **selectable text view**, select words, press **Add note** (`Cmd+Shift+N`). The message gets "Mark 1 (file.md lines 12-14): note" and the quoted lines as data. The model reads text better as text, and it costs fewer tokens. This is also the accessible path (8.1).

#### Old section 5.5 "Anything": window-region capture (slice 5)

- **Margin's own window only**: `webContents.capturePage(rect)` in the main process via a new IPC `desktop.capture.window({rect?})`. No screen-recording permission needed.
- **Never the desktop.** No `desktopCapturer`, no `screencapture`, no call into `desktop/computer/`. A test asserts the module does not import `desktopCapturer` and the handler refuses any window id except Margin's own (the one place a drift to "whole screen" could happen quietly).
- UX: a menu item and button **Mark up this window**; whole window by default, optional **Crop**. The fallback for any surface not covered (a chat message, a chart, Home).

### Old section 6. Does the model need a tool? No.

- **v1: no tool.** Picture and text go in the user message: no change to the frozen tool list, no tool-description tokens, no prefix-cache disturbance. That is the point.
- **Later, optional:** `see_annotations(chat_attachment_id)` to get the list back on a follow-up turn and let old pictures be stubbed out of context. Build only if long chats show the model losing marks, and only through the "intent once per chat" mechanism, never mid-chat.
- **No vision, no button.** If there is no mmproj, Send is replaced by one line "This model can't see pictures. Marks were turned into text: ...", and notes go to the box without a picture. Use the same flag `chat.service.ts` uses for the PDF-as-image fallback.
- Prompt injection: see 3.5; a slice-1 unit test with hostile text in `covered` proves it only appears inside the quote block.

### Old section 7. Saving and privacy

- The annotated picture is stored **only in the chat's attachments**, like any attached image. Not copied to "Made for you".
- No file by default. One **Save a copy** action in the overflow writes the PNG to the Files tab through the existing store route. The person chooses.
- Deleting the message deletes the attachment. Discard drops unsent marks from memory.
- Nothing leaves the Mac: local model, no upload, no cloud, no analytics.
- A signed-in page capture is a normal **user message** in the person's own chat, not tool output, and is not routed through a tool, so it cannot leak into the notebook by a tool path. **Decided by the maintainer (Q3, 2026-12-08): no special treatment.** The data and model are local and he trusts the model: no `private=true` tag, no exclusion from notebook or learning notes. Build nothing for this.
- Logs: never the picture, `covered` text or notes; only counts ("3 marks, 1 page, 412 KB").

### Old section 8. UI placement and wireframes

#### Old section 8.1 Accessibility (keyboard-only way to add a note anchored to selected text)

- On any text surface, select with the keyboard and press `Cmd+Shift+N` (**Add note on selection**; in a text file arrow keys move a line cursor and Shift+arrows select whole lines). This creates a `range`-anchored mark, moves focus to its note box, and `Esc` returns to the surface.
- The Browser's page text is in the native view with its own focus, and a frozen picture has no text. So the notes list has **Add a note without a picture mark** ("Note" for the whole page), and the text selected at freeze time (5.1) is offered as the first quoted line.
- Marks can be placed by keyboard: arrow keys move a visible crosshair by 10 px (Shift 50), `Enter` drops the mark or starts and ends a drag. Every mark is a focusable list item; Delete works there.
- Toolbar is `role="toolbar"` with roving tabindex, `aria-label` and `aria-pressed`. The overlay has `role="img"` with a live `aria-label` ("3 marks"); the notes list is the text equivalent. Marks have shape plus number, not colour alone.

#### Old section 8.2 Browser panel (1440, side panel about 480 px wide)

The browser bar gains a **Mark up** `ActionButton`. Frozen: a 6-tool toolbar, Undo, Redo, an overflow (Whole page, Save a copy, Clear), the marked picture, Close and Send to model. The notes list appears only after the first mark (side sheet at 1440, bottom sheet at 390): number, note field and one grey text-under-it line per mark, plus "Add a note for the whole page"; selecting a note highlights its mark. It edits in place (not an accordion); the field is in the **sheet**, consistent with "no in-row forms".

#### Old section 8.3 PDF page with marks

Header with file name, zoom and "Page 4 of 12", the toolbar, the page with marks, and a step-3 footer "Pages with marks: [x] 4 [x] 7 [Send]" only when more than one page has marks.

#### Old section 8.4 The send step (what the chat looks like after)

An empty chat (model not yet called), the picture thumbnail attached, the composed text in the box with the cursor there, editable.

#### Old section 8.5 Phone, 390 px

Send always visible at 44 px; picture fits the width; toolbar scrolls sideways (`ScrollCarousel`); "Notes (2)" opens a bottom sheet (`DisclosureTrigger`), not inline.

### Old section 9. Responsive checks

1440: panel beside chat, notes sheet right of the picture. 1024: same, narrower; labels shorten to tooltips only if they would wrap (never drop the icon). 768: notes as a bottom sheet, tap targets at least 44 px. 390: full screen, toolbar scrolls sideways, Send pinned, `scrollWidth <= clientWidth`, drawing does not scroll the page. Each width asserts no overflow, six tools with accessible names, and marks staying on the same picture feature after a resize (compare fractions).

### Old section 10. Slices (small PRs, in order)

One builder at a time (Mac memory). Every slice: RED tests first, an off-screen Electron spec at the four widths, `svelte-check` 0 errors, vitest, the AGENTS.md "Same pattern elsewhere" line. 1 **Layer + images + send + measure** (medium, includes the token measurement and `docs/PERFORMANCE.md`); 2 **Browser** (`LiveBrowser` freeze/restore, `marksContext`, `fullPage`; tested on a local fixture page, never a real site); 3 **PDF** (built, C-199); 4 **Text/markdown/code files (range notes)**; 5 **Window region** (`desktop/capture.js`, IPC, menu item; `node --test` that other windows are rejected); 6 `see_annotations` tool (later, only if needed). Each slice updates `docs/UI-CHANGES.md` ("Mark up") and slice 2 `docs/BROWSER-AND-COMPUTER.md`.

### Old section 11. Risks

Native browser view: freeze to a matching screenshot (risk: a flicker at swap). Image tokens above the guess: measure and fix the constant, cap size and 4 PDF pages. Whole-page capture is heavy: default to the viewport, height-capped, "scaled down" note. Hostile page text: quoted-as-data, clipped, injection test. Private page data in notebook: Q3, no special tagging. Drawing eats touch scroll: `touch-action: none` only while a tool is on. "Whole screen" capture sneaking in: own-window IPC only, tested. Memory: one surface at a time, release the bitmap on close. No vision: marks become text with a one-line explanation (6).

### Old section 13. Definition of done (every slice)

1. RED tests shown first; green with the numbers in the PR body.
2. Electron spec at 1440, 1024, 768, 390, off-screen, throwaway data folder and ports (never :8123/:8124 or the maintainer's profile); screenshots read; no horizontal overflow.
3. `npx vitest run --project=unit`, `svelte-check` 0 errors, `scripts/typecheck.sh` baselines not grown, no `any`, files under about 300 lines.
4. PR body ends "Same pattern elsewhere: fixed / logged as C-nn" with siblings checked.
5. Servers stopped by PID; worktree removed after merge.
6. "Not verified" only if physically impossible.

## Old section 12. Maintainer answers (2026-12-09)

| # | Decision |
|---|---|
| 1 | Inside a chat, Send adds to that chat; from anywhere else it starts a new chat. |
| 2 | **Image and Browser are built together** (not image first). |
| 2a | Consequence: the image slice and the Browser slice are dispatched back to back and shipped as one feature; the shared layer is built once. |
| 3 | No special private tagging (decided 2026-12-08). |
| 4 | No copy in "Made for you"; only in the chat, plus one "Save a copy" button. |
| 5 | Text and code files: marks become quoted text notes, picture optional. |
| 6 | All 6 tools: pin, box, arrow, highlight, pen, text. |
