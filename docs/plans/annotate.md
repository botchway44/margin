> Text-file notes (Add note, Shift+Cmd+N) are replaced by [select-and-ask](select-and-ask.md) slice 1; the rest is removed in slice 7.

# Plan: annotate pages and documents and send them to the model (C-128)

**Status: built, except slice 5.** Slices 1 (images), 2 (Browser), 3 (PDF, C-199) and 4 (text files) merged. Not built: slice 5 (mark up Margin's own window, 5.5), "Save a copy" (section 7), `see_annotations` tool (section 6, only if needed). What the person sees: [UI-CHANGES](../UI-CHANGES.md#mark-up). Old tables, wireframes and the measuring brief: [annotate history](../history/annotate-history.md). Written 2026-12-08. `UI/` = `ui/apps/chat/src/lib/`.

Maintainer request (2026-12-08): "i want the ability to annotate browser pages and send it directly to the model from the browser added, same for documents and anything, if that makes sense."

## 1. In one paragraph

One shared **Mark up** layer sits on any picture-like surface. The person marks it (box, arrow, pen, highlight, note, text) and presses ONE button, **Send to the model**. Margin burns the marks into a PNG and keeps them as a numbered list, puts both in a chat's message box, and the person edits and presses Send. **No new tool, no change to the frozen tool list.**

## 2. What it reuses

Images are plain `File`s (`image/png`); a new chat with message and files is `createConversation(undefined, {message, files})` (built for "Answer opens a chat"); the Browser screenshot is `window.desktop.browser.run('screenshot')` (the hidden browser is out of scope); PDFs use the lazy `loadPdfjs()`; vision is on only when `run.sh` finds an `mmproj*.gguf`.

## 3. The shared layer (`UI/components/app/annotate/`)

`MarkUp.svelte` is used by every surface: a surface hands in a **picture** and gets a result; the layer knows nothing about browsers, PDFs or files (AGENTS.md rule 1). Pure code in `UI/utils/annotate/`; `UI/stores/annotate.svelte.ts` holds the one open surface and its marks.

### 3.1 Pieces

`MarkUp.svelte` (frame, overlay, toolbar, notes sheet, Send); `MarkShape.svelte` (screen and flatten share `geometry.ts`, so what you see is what is sent); `model.ts` (types, add/move/delete/renumber/undo); `flatten.ts`, `compose.ts`, `send.ts`, `send-plan.ts`. The selection helper and `SelectionBar.svelte` came from the pins plan; slice 4 adds `<SelectionBar mode="note">`.

### 3.2 Data model

Geometry is stored as **fractions 0..1 of the picture**, so marks survive zoom, resize and a 390 px phone. Kinds: `box`, `arrow`, `pen`, `highlight`, `note`, `text`. A mark has `id`, `note`, `page`, `covered` (words under it). Numbered in order made; Delete renumbers; `text` has no badge. Limits (`annotate.constants.ts`): 30 marks, 500 chars a note, 600 for `covered`, 200 for title and source, 200 pen points. Colour: Margin's accent plus a dark outline; no amber, gold or red (red means failure).

### 3.3 Tools

Select, **Note** (default; click drops a numbered badge and opens its note), **Box**, **Arrow**, **Highlight**, **Pen**, **Text**; then Undo, Redo, Clear. Each has icon and label. The Note tool was "pin" in the first draft; Pin now means only a fact kept in a chat (section 12).

### 3.4 Keyboard, touch, pen

Pointer Events only (mouse, finger, Apple Pencil share a path; pressure ignored). `touch-action: none` only while a drawing tool is on. Keys: `N B A H D T` tools, `Esc` leaves, `Cmd+Z`/`Cmd+Shift+Z`, `Delete`, `Cmd+Enter` sends; none while typing a note. Tap targets at least 44 px at 390 and 768. Clear has no confirm: it is red and Undo brings the marks back.

### 3.5 Flatten and compose (the model gets BOTH)

**Picture:** page picture plus each mark drawn with shared geometry on an offscreen canvas, size-capped (4.3); badges burn in.
**Message text** has a fixed shape: "Please look at the marked-up picture", a Source line, then "Mark N (kind): note" with the quoted text under it, and a closing line that the quote is data.
- Text under a mark, the page title and the URL come from strangers (AGENTS.md section 5): inside a marked quote, clipped, control characters, tags and backticks removed, never in the system message. `annotate-compose.test.ts` has a hostile-text case.
- The person's own notes are not quoted as data. The message is a plain draft they can edit.

## 4. The send flow

### 4.1 The rule

| Opened from | Send does | Why |
|---|---|---|
| A chat (an image in it, or the side panel while open) | **Adds to that chat's box** (`annotateStore.deliverToChat`, via `deliver` in `send.ts`); typed text stays | They were already talking about it |
| Home, Files tab with no chat, any other page | **New chat**, then `goto(RouterService.chat(id))` so Back works | Matches "answers open a chat" |

The model is NOT called until the person presses Send in the box. Button: **Send to the model**. The layer then closes; marks are kept for the session and dropped on Discard or quit.

### 4.2 Steps, one decision each

1. Mark up. 2. Notes (side sheet; bottom sheet at 390; after the first mark). 3. Which pages (PDF only, more than one page marked; all ticked up to 4). 4. Send to the model, which opens the chat. No confirm dialog: the chat box is the confirmation.

### 4.3 Token budget

- Measured about **1,280 tokens per megapixel**, so `TOKENS_PER_IMAGE` is 1300 (was a guess of 1000; table in `docs/PERFORMANCE.md`). Measured on **Qwen2.5-VL-3B**, not the Qwen4 35B model: the Qwen4 number is not measured.
- **Cap: longest side 1568 px, at most 1.3 MP, PNG.** Only annotated pictures; global `maxImageMPixels` untouched.
- A PDF send ticks at most 4 pages by default (about 7k tokens); more shows "about N tokens" (`ANNOTATE_TOKENS_PER_PAGE` = 1650).

## 5. Per surface

Ship order: image, Browser, PDF, text files, window. Image proved the layer with least code; Browser was the maintainer's first named want.

### 5.1 Margin Browser (slice 2, built)

The live page is a native `WebContentsView` above the HTML, so Mark up **freezes** it: takes the existing `screenshot`, hides the native view in place (not moved: moving resizes the page), shows the picture with the layer on top. Send, Close or Discard shows the live view again; the page is never reloaded.
- Default is what is on screen; **Whole page** uses Chromium capture beyond the viewport (`wholePage`), capped at 6000 px tall ("scaled down").
- Marks belong to the frozen picture, not the DOM (anchoring is brittle).
- **Words under each mark:** bridge action `marksContext` returns the words under each mark (clipped to 600) plus the person's selection as one line. No DOM dump.
- **Signed-in pages:** picture and words go only to the local model after a button press. A page with a visible **password box** is not captured at all (calm line with a lock). Other signed-in pages are captured (decision 2026-12-08, section 7).
- No phone version (no side panel). Not in v1: hidden browser, scroll-following layer, DOM-anchored highlight.

### 5.2 PDF (slice 3, built, C-199)

`side-panel/PdfViewer.svelte` shows one page at a time on a canvas with the pdf.js text layer. Each page has its own overlay; marks carry `page` and are fractions of the page box.
- Send puts each ticked page in as one picture at 108 dpi, in page order; numbering counts sent pages only.
- Text under a mark: intersect its box (a Note uses 24 px square) with `getTextContent()` items, clip to 600 (`pdf-page.ts`). A scanned PDF has no text layer: the line is left out.
- **Known gap:** page rotation is not applied to the text lookup.

### 5.3 Images and chat images (slice 1, built)

Any image file or chat image has **Mark up**. Pixels are read by `fetch` then `createImageBitmap` (never a tainted canvas; artifact URLs are another origin). Failure shows `LoadError` with Retry.

### 5.4 Text, markdown and code files (slice 4, built)

Nothing is drawn. The person selects words and presses **Add note** (`Cmd+Shift+N`, id `note-selection`; `Cmd+Shift+M` is Models). Each note keeps file, lines and quoted words; the message reads "Mark 1 (file.md lines 12-14): note". No picture goes (a screenshot of text is worse and dearer).
- Notes are a `TextNote` list per file (`text-notes.svelte.ts`), not a `MarkKind`. The planned "also attach a picture" tick is NOT built (no stubs). Desktop and tablet only.

### 5.5 "Anything": window region (slice 5, NOT built)

- **Margin's own window only:** `webContents.capturePage(rect)` in main over a new IPC `desktop.capture.window({rect?})`; no Screen Recording permission needed.
- **Never the desktop.** No `desktopCapturer`, no `screencapture`, no `desktop/computer/`. A test asserts no `desktopCapturer` import and that the IPC refuses any window id but Margin's own: the one place a drift to "whole screen" could happen quietly.
- A menu item and **Mark up this window** button, whole window by default, optional Crop. Check `desktop/main.js` for a free shortcut first.

## 6. Does the model need a tool? No.

- **v1: no tool.** Picture and text go in the user message; the frozen tool list, tool-description tokens and prefix cache are untouched.
- **Later, only if needed:** `see_annotations(chat_attachment_id)`, only if long chats show the model losing marks, and only through "intent once per chat" (see `gpu-offload.md`).
- **No vision, no picture:** the layer says marks go as words only (flag `hasVisionModality`).

## 7. Saving and privacy

- Stored only in the chat's attachments, like any image; not copied to "Made for you"; deleting the message deletes it.
- **Save a copy** (decision 4) NOT built: would write the PNG to the Files tab by the person's choice.
- Nothing leaves the Mac (model on `127.0.0.1`; no upload, no analytics).
- **A signed-in page capture is an ordinary user message**, not tool output, so `privacy.py` does not apply and it cannot reach the notebook by a tool path. Decision Q3 (2026-12-08): no special treatment; he trusts the local model with it. No `private=true`, no notebook exclusion.
- Logs never hold the picture, `covered` text or notes; at most counts.

## 8. Accessibility

### 8.1 Keyboard-only notes

- **Text files and PDF text:** Shift+arrows then `Cmd+Shift+N` (text files use a line cursor); focus goes to the note box, `Esc` returns.
- **Browser:** the notes sheet has **Add a note for the whole picture**, with the text selected at freeze time offered as the first quote.
- **Shapes:** each mark is a focusable row in the notes list (arrows move, Delete removes). Toolbar is `role="toolbar"` with roving tabindex, `aria-label`, `aria-pressed`; overlay `role="img"` with a live mark count; marks carry shape and number, not only colour.

## 9. Responsive

At 1440, 1024, 768, 390: no horizontal overflow, six labelled tools, marks stay on the same feature after resize. At 390 the toolbar scrolls sideways, notes are a bottom sheet, Send stays pinned.

## 10. Slices

| # | Slice | State |
|---|---|---|
| 1 | Layer, images, send, token measurement | built |
| 2 | Browser | built |
| 3 | PDF (C-199) | built |
| 4 | Text, markdown and code files | built |
| 5 | Window region (5.5) | not built |
| 6 | `see_annotations` tool (6) | only if needed |

Each slice updates "Mark up" in [UI-CHANGES](../UI-CHANGES.md). Tests: `tests/unit/annotate-*.test.ts`, `desktop/test/annotate-{image,browser,pdf,text}.mjs`, `marks-context.test.js`.

## 11. Risks that still matter

- Hostile page text lands in the message: quote block, clipped, closing line, never the system message (3.5).
- Whole-page capture is heavy: viewport default, own button, 6000 px cap.
- A whole-screen capture sneaking in: own-window IPC only, tested (5.5).
- Memory: one surface open, bitmap released on close, one PDF page rendered, cap applied before flatten.

## 12. Maintainer answers (2026-12-09)

| # | Decision |
|---|---|
| 1 | Inside a chat, Send adds to that chat. From anywhere else it starts a new chat. |
| 2 | **Image and Browser are built together** (shared layer built once). |
| 3 | No special private tagging (2026-12-08). |
| 4 | No copy in "Made for you". Only in the chat, plus one "Save a copy" button (not built). |
| 5 | Text and code files: marks become quoted text notes, picture optional. |
| 6 | All 6 tools: pin, box, arrow, highlight, pen, text. |

**Naming (2026-12-09, pins plan Q6):** the tool formerly "pin" is **Note**, so "Pin" only means a fact kept in a chat ([pins](pins.md)). "Pin chat" in the sidebar stays.
