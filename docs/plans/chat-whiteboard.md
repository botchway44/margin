# A whiteboard in a chat (slice 1 built, C-399, PR #821; slice 2 not built)

Owner, 2026-12-15: "in a chat I can start a drawing board for us to do system design interviews ... Not just system design but any other, and add shapes and stuff ... We can use how Excalidraw also does this."

## Decisions (owner, 2026-12-15)

1. Engine: embed Excalidraw.
2. Board tools use the same permission system as connectors and the signed-in browser (section 3b). Nothing is hard-coded to ask.
3. `/interview` is built in, as generic templates (section 4). A blank board with no template is the default.
4. One board per chat. Several named boards per chat is a later board line.
5. Opening it: both a Board tab and `/board`.
6. Defaults: `board_edit` (add, move, relabel, note) is Always allow; delete/clear (`board_remove`) is Needs approval.
7. User templates are files in a folder. There is no in-app template editor now; an editor can come later.

## Slice 1, as built
The Board tab, `/board` and Option+Cmd+B, Excalidraw 0.18.1 as one lazy chunk (`components/app/board/board-mount.ts`), the toolbar trimmed (library, extra tools, help links, lock and image tool hidden; no embeds, AI or collaboration), fonts served from `static/board-assets/` (copied from the package at build time by `scripts/copy-board-assets.mjs`; the 12 MB Chinese font is left out, and the desktop app refuses the esm.sh fallback host for it), autosave 1 s after a change and on close, chat switch and quit, `board.excalidraw` in the chat folder through `GET/PUT /api/chats/<id>/board` (5 MB cap, a damaged file set aside as `board.excalidraw.bad`), exports (PNG, SVG, JSON) from the board's menu saved as new files `board-<date>-<time>.png|svg|json` in the chat's work folder (never replacing a file). The e2e is `desktop/test/whiteboard.mjs` (no request leaves the app, checked with a failing route). Not on the new-chat page (no folder yet) and not on a phone (no side panel). The Files view will list the exports when the Files-per-chat route lands.

## 1. What the person does

- The side panel gets a **Board** tab (beside Files, Browser, Tasks). A chat has at most one board. Opening the tab on a chat with no board shows an empty canvas; the first stroke creates it.
- The Board tab is the `board` kind of the tab strip in docs/plans/panel-tabs.md, which merges first.
- `/board` in the composer opens the tab too. `/interview <template>` opens it with a template (section 4); an empty board also offers "Start from a template".
- Toolbar: select, box, ellipse, diamond, arrow (snaps to shapes), line, text, freehand pen, eraser, undo/redo, a few colours, export (PNG, SVG, JSON). That is Excalidraw's own toolbar, trimmed (section 2).
- **Ask about the board**: one button under the canvas, "Get feedback". It adds a card to the composer ("Board: 6 shapes, 5 arrows") like an Ask card. The model then reads the board with `board_read`. The person can also just type "look at my diagram".

## 2. The engine: embed Excalidraw (recommended)

| | (a) Excalidraw | (b) extend Margin's ink | (c) Drawesome |
|---|---|---|---|
| Shapes, arrows bound to shapes, text in shapes | yes | boxes/arrows exist (`utils/ask/marks.ts` (was `utils/annotate/model.ts`)), no binding, no text in shapes | no: freehand strokes only |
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
- **`board_edit`** takes a short list of operations: add a shape/text/arrow (from/to by id), move, relabel, delete, and `note` (a red sticky beside an element, used for feedback). It is built on Excalidraw's `convertToExcalidrawElements`. Max 50 operations a call. Delete and clear are a separate tool, `board_remove`, so they can have their own level (3b). Each model change on the open board is one undo step (on a closed board it writes the file: no undo), and its elements carry `customData.by = "model"` with a thin dashed outline until the person touches them.

### 3b. Permissions: the same levels as connectors

The board is a built-in source, `board`, in the existing store (`store/src/chatstore/connectors/permissions.py`, `utils/connector-permissions.ts`). It has the same three levels (Blocked / Needs approval / Always allow) and a level per group, set under Settings > Connectors > Board:

| Group | Tools | Default | Why |
|---|---|---|---|
| Read the board | `board_read` | Always allow | It only reads the person's own board in this chat. |
| Add, move, relabel, note | `board_edit` | Always allow | Feedback is the point. A card on every note would kill an interview. On the open board each call is one undo step; changes to the person's own shapes ask at board_remove's level. |
| Delete or clear | `board_remove` | Needs approval | It removes the person's own work. Undo exists, but they may not notice. |

- `board_show` is Always allow but selects the Board tab only once per assistant run per chat (a repeat answers "I already showed the board once this turn; I did not switch your view."). A saved-file write that timed out is read back after about 1.5 s: a write that lands in that short wait is reported as done; a later one is still reported as failed (a limit, see docs/SECURITY.md).
- Approval card: "Remove 3 shapes from this chat's board: "Cache", "Queue", 1 arrow?" with the buttons Allow and Don't allow. For a clear: "Clear the whole board (24 shapes)?". The names on the card are the person's own words. They are quoted, cut to 40 characters and cleaned like other names.
- **"Allow removals in this chat"** (C-420): when the removal card is about board_remove's level (Needs approval), it has a third button between Allow once and Reject. It covers removing shapes and changing your own shapes on this board, in this chat only, unless board_edit itself is set to Needs approval (that card still shows): for the rest of that chat those calls run with no card. A `clear` under it removes what is on the board at that moment (the card says so). It ends when you open another chat or start a new one, delete the chat, close or reload Margin, or press Ask again; it is kept in memory only and never changes the Connectors level. While it is on, a line above the message box (in the chat, so also on a phone and with the Board tab closed) says "Removals allowed in this chat" with an "Ask again" button. Blocked is decided first and always wins. The answer starts the grant only from a card that offered it, for the chat that made the call and is on screen. The card's line "Set to \"Needs approval\" in Connectors" still points to the permanent switch, and the button is absent at Always allow (there is no card).
- "Allow everything": the board declares the switch (`can_everything`, as the signed-in browser does). While it is on, every group that is not Blocked runs without asking. While it is off, each group follows its own level.
- **Blocked always wins.** A Blocked tool is not offered to the model, and a call to it is refused. The level is read fresh at each call (`connectorPermissions.check`).
- A scheduled job gets no board tools in v1.

## 4. Templates and `/interview`

A blank board is the default, and the tools work for any drawing. A template is optional: a starting prompt plus an optional starter layout.
- Shipped templates: system-design interview, architecture review, flowchart/process, wireframe, brainstorm/mind map. Each is a plain folder in the app: `templates/board/<name>/prompt.md` (front matter `title`, a one-line `description`, then the prompt) and an optional `start.excalidraw`.
- Picking a template: an empty board shows "Start from a template" (title plus one line each). Or type `/interview <template>`; `/interview` alone asks which one. Picking adds the prompt as a system note in the chat and loads the starter layout. The note then belongs to that chat.
- The system-design prompt walks requirements, scale estimates, API, data model, high-level design, deep dives, and trade-offs. After each stage it calls `board_read`, gives feedback as notes, and keeps a rubric (done, weak or missing for each stage) that it posts at the end.
- Your own templates: the same folder shape in `~/.margin/templates/board/`. It is read as text and capped (prompt 8,000 characters, layout 1 MB). A bad template is skipped, not shown. The shipped ones are read-only. To change one, copy it to your folder, and a copy with the same name wins. "Save board as template" is a later line.

## 5. Saving

- The board is a file in the chat's folder (`store/src/chatstore/chatdirs.py:161`): `board.excalidraw` (Excalidraw's own JSON, so the desktop app can open it). It autosaves 1 s after the last change through the store's file write. The store stays stdlib-only and only checks size: 5 MB cap, images inside it capped as for attachments.
- It is restored when the chat opens. `PanelTab` gains `'board'` (`stores/panel-by-chat.ts:10,24`), so the per-chat panel remembers the tab. A file that does not parse is ignored and kept aside as `board.bad.excalidraw`, never thrown.
- Export: PNG, SVG, JSON to Downloads. Not versioned beyond undo in v1.

## 6. Security

The fence for shape text (section 3). No network from the board (fonts local, library/embeds/collab/AI off, tested). The file size caps. Pasted pictures are re-encoded like Ask pictures. The board tools go through the connector levels (3b), checked at the same gate as other tools (`stores/agentic/index.svelte.ts:1102`). Add a "Board" section to `docs/SECURITY.md`.

## 7. Tests

- Unit: the board summary (labels, arrows from/to, groups, caps, fence), `board_edit` operations, bad-file handling, `panel-by-chat` with `'board'`.
- One real-Electron spec, `desktop/test/board.mjs`, at 1440/1024/768/390, asserting state: draw a box and an arrow, the file is saved, `board_read` returns both with the arrow's from/to, reload restores them, and no request leaves the app. No real model and no real site.
- **UI checks without Stageshow.** Stageshow cannot drive the app: it is a React skill for faux-UI demos, and its scripts expect its own demo pages. The board is checked by our own Electron e2e plus screenshots at the four widths, plus a hand-made jump check. That check samples the board's frame and toolbar boxes every animation frame while the board loads and while it pans and zooms. It asserts that the board's frame and toolbar boxes stay put except for the intended change (no layout jump, no overflow).
- Permissions: Blocked removes the tool and refuses a call. Needs approval shows the card. "Allow everything" skips the card but never overrides Blocked. Delete defaults to Needs approval.
- Templates: the shipped ones list; a user template overrides one of the same name; a bad or oversized template is skipped.

## 8. Risk, files, slices

Risk: MEDIUM (a new dependency, new model tools, and a file in the chat folder). Slice 2 also touches the permission store, so its review is the Opus security review. License CI (`scripts/ci/license-check.py`) must pass, and Excalidraw plus its MIT dependencies go into `THIRD_PARTY_NOTICES.md`.

Files: `components/app/side-panel/SidePanel.svelte`, `stores/side-panel.svelte.ts:18`, `stores/panel-by-chat.ts:10,24`, a new `components/app/board/Board.svelte`, new `utils/board/{summary,edit}.ts`, `stores/tools.svelte.ts:153`, `stores/agentic/index.svelte.ts:1102`, `services/ask-parts.ts`, `THIRD_PARTY_NOTICES.md`, `docs/SECURITY.md`, `docs/ASK.md`, `store/src/chatstore/connectors/permissions.py`, `utils/connector-permissions.ts`, a new `templates/board/` (five folders).

1. **Slice 1, the board and saving:** the tab, lazy Excalidraw, the features turned off, local fonts, the autosave file, restore, export, the no-network test, and a bundle-size note in the PR.
2. **Slice 2, the model's tools, permissions and templates:** `board_read`, `board_edit`, `board_remove`, the `board` source and levels, the fence, "Get feedback", templates and `/interview`, and the e2e with the jump check.

## Later lines

- Several named boards per chat.
- "Save board as template".
- An in-app template editor.
