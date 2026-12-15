# A whiteboard in a chat (plan, nothing built)

Owner, 2026-12-15: "in a chat I can start a drawing board for us to do system design interviews ... Not just system design but any other, and add shapes and stuff ... We can use how Excalidraw also does this."

## 1. What the person does

- The side panel gets a **Board** tab (beside Files, Browser, Tasks). A chat has at most one board. Opening the tab on a chat with no board shows an empty canvas; the first stroke creates it.
- `/board` in the composer opens the tab too. `/interview` opens it and starts interview mode (section 4).
- Toolbar: select, box, ellipse, diamond, arrow (snaps to shapes), line, text, freehand pen, eraser, undo/redo, a few colours, export (PNG, SVG, JSON). That is Excalidraw's own toolbar, trimmed (section 2).
- **Ask about the board**: one button under the canvas, "Get feedback". It adds a card to the composer ("Board: 6 shapes, 5 arrows") like an Ask card. The model then reads the board with `board_read`. The person can also just type "look at my diagram".

## 2. The engine: embed Excalidraw (recommended)

| | (a) Excalidraw | (b) extend Margin's ink | (c) Drawesome |
|---|---|---|---|
| Shapes, arrows bound to shapes, text in shapes | yes | boxes/arrows exist (`utils/annotate/model.ts:35-63`), no binding, no text in shapes | no: freehand strokes only |
| Data the model can read | plain JSON: id, type, x/y/w/h, text, `startBinding`/`endBinding`, `containerId`, `groupIds` | ours, but we must invent binding and labels | point lists: a text model can read nothing useful |
| Licence | MIT (0.18.1) | ours | not checked; confirm before any use |
| Cost | mount + strip features | months to reach a usable board | small, but does not solve the problem |

**Recommendation: (a).** Margin already ships React (19.3.1) inside Svelte for one component, `components/app/home/LiveLine.svelte`, with `createRoot` on a host div, and both are in `THIRD_PARTY_NOTICES.md:109-116`. A `Board.svelte` follows the same pattern. Excalidraw's peer range includes React 19.

Honest costs and unknowns:
- **Size.** The npm package is 46.8 MB unpacked (dev builds, maps, fonts, locales). The real chunk is several MB; measure it in slice 1. Load it with `import()` only when the Board tab opens, so the chat and Home do not pay for it.
- **Offline fonts and assets.** By default 0.18 fetches its fonts from a CDN. Set `window.EXCALIDRAW_ASSET_PATH` to fonts copied into `static/` at build time, and add a test that the board makes no network request.
- **Features to turn off:** library browsing (links out to the library site), embeddable iframes (`validateEmbeddable` false), collaboration (not in the package; keep it that way), and the text-to-diagram/AI dialogs. Keep Mermaid import (it runs locally).
- **CSP and the brand guard.** Check that the chunk needs no `eval`, adds no worker from a blob the CSP refuses, and that `no-llama-brand.test.ts` stays green.
- **Theme and a11y.** Pass dark/light as LiveLine does. Excalidraw's canvas is not screen-reader friendly. `board_read` text is the accessible view, and we say so.

## 3. How the model sees and changes the board

Board tools are page-side tools (like `read_media`, `stores/tools.svelte.ts:749`). They exist only while the chat has a board.
- **`board_read`** returns compact text, never raw JSON: a one-line summary ("7 boxes, 6 arrows, 2 groups"), then one line per shape (`[b3] box "API gateway" at 420,180 140x60`), one line per arrow (`[a2] arrow "writes" b3 -> b5`), free text, groups, and freehand counted, not listed. Labels are the person's words, but text in shapes is untrusted (it may be pasted from anywhere), so it goes inside the fence from `services/ask-parts.ts:208` (fresh token, `| ` lines). Caps: 500 elements and 20,000 characters, with "cut" said when cut. With a vision model (`modelSupportsVision`) it also attaches a PNG export (max 2,048 px a side). A text-only model gets the text alone.
- **`board_edit`** takes a short list of operations: add a shape/text/arrow (from/to by id), move, relabel, delete, and `note` (a red sticky beside an element, used for feedback). It is built on Excalidraw's `convertToExcalidrawElements`. Max 50 operations a call. It never deletes the person's shapes without an approval card. Adds and notes need no card (they are undoable and in the chat's own board). Each model change is one undo step, and its elements carry `customData.by = "model"` with a thin dashed outline until the person touches them.

## 4. Interview mode and other uses

A built-in prompt (not a new skill system): `/interview [topic]` puts a short system note in the chat. The model walks requirements, scale estimates, API, data model, high-level design, deep dives, and trade-offs. After each stage it calls `board_read`, gives feedback as `note`s, and keeps a rubric (one line per stage: done, weak, missing) that it posts at the end. The same tools serve architecture reviews, flowcharts, wireframes and brainstorming with no extra mode.

## 5. Saving

- The board is a file in the chat's folder (`store/src/chatstore/chatdirs.py:161`): `board.excalidraw` (Excalidraw's own JSON, so the desktop app can open it). It autosaves 1 s after the last change through the store's file write. The store stays stdlib-only and only checks size: 5 MB cap, images inside it capped as for attachments.
- It is restored when the chat opens. `PanelTab` gains `'board'` (`stores/panel-by-chat.ts:10,24`), so the per-chat panel remembers the tab. A file that does not parse is ignored and kept aside as `board.bad.excalidraw`, never thrown.
- Export: PNG, SVG, JSON to Downloads. Not versioned beyond undo in v1.

## 6. Security

The fence for shape text (section 3). No network from the board (fonts local, library/embeds/collab/AI off, tested). The file size caps. Pasted pictures are re-encoded like Ask pictures. `board_edit` goes through the same approval gate as other tools (`stores/agentic/index.svelte.ts:1102`). Add a "Board" section to `docs/SECURITY.md`.

## 7. Tests

- Unit: the board summary (labels, arrows from/to, groups, caps, fence), `board_edit` operations, bad-file handling, `panel-by-chat` with `'board'`.
- One real-Electron spec, `desktop/test/board.mjs`, at 1440/1024/768/390, asserting state: draw a box and an arrow, the file is saved, `board_read` returns both with the arrow's from/to, reload restores them, and no request leaves the app. No real model and no real site.
- **Stageshow:** it is a React skill for filming and checking faux-UI marketing demos. Its scripts expect its own demo pages, so it cannot drive a Svelte/Electron app as-is. Its idea of checking layout jumps between frames could be borrowed by hand, but our `.mjs` e2e is the real check. Not tried.

## 8. Risk, files, slices

Risk: MEDIUM (a new dependency, new model tools, and a file in the chat folder; no auth or money). License CI (`scripts/ci/license-check.py`) must pass, and Excalidraw plus its MIT dependencies go into `THIRD_PARTY_NOTICES.md`.

Files: `components/app/side-panel/SidePanel.svelte`, `stores/side-panel.svelte.ts:18`, `stores/panel-by-chat.ts:10,24`, a new `components/app/board/Board.svelte`, new `utils/board/{summary,edit}.ts`, `stores/tools.svelte.ts:153`, `stores/agentic/index.svelte.ts:1102`, `services/ask-parts.ts`, `THIRD_PARTY_NOTICES.md`, `docs/SECURITY.md`, `docs/ASK.md`.

1. **Slice 1, the board and saving:** the tab, lazy Excalidraw, the features turned off, local fonts, the autosave file, restore, export, the no-network test, and a bundle-size note in the PR.
2. **Slice 2, the model's tools and interview mode:** `board_read`, `board_edit`, the fence, "Get feedback", `/interview`, and the e2e.

## Open questions

1. Engine: Excalidraw (recommended), or our own ink?
2. Entry: Board tab plus `/board` (recommended), or tab only?
3. Model deleting shapes: an approval card (recommended), or undo only?
4. Interview: a built-in `/interview` prompt (recommended), or tools only, with the person asking?
5. Saving: one board per chat (recommended), or several named boards?
