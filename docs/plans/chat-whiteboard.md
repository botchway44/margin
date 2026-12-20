# A whiteboard in a chat (slice 1 built, C-399, PR #821; slice 2 not built)

Owner, 2026-12-15: "in a chat I can start a drawing board for us to do system design interviews ... Not just system design but any other, and add shapes and stuff ... We can use how Excalidraw also does this."

## Decisions (owner, 2026-12-15)

1. Engine: embed Excalidraw.
2. Board tools use the same permission system as connectors and the signed-in browser (3b). Nothing hard-coded to ask.
3. `/interview` is built in, as generic templates (4). A blank board is the default.
4. One board per chat. Several named boards is a later line.
5. Opening: a Board tab and `/board`.
6. Defaults: `board_edit` Always allow; `board_remove` (delete/clear) Needs approval.
7. User templates are files in a folder. No in-app editor now.

## Slice 1, as built
Board tab, `/board`, Option+Cmd+B; Excalidraw 0.18.1 as one lazy chunk; toolbar trimmed (no library, embeds, AI, collaboration); fonts local from `static/board-assets/` (12 MB Chinese font left out); autosave 1 s after a change and on close, switch and quit; `board.excalidraw` in the chat folder via `GET/PUT /api/chats/<id>/board` (5 MB cap, a damaged file set aside as `board.excalidraw.bad`); exports (PNG, SVG, JSON) saved as new files in the chat's work folder, never replacing one. E2E `desktop/test/whiteboard.mjs` (no request leaves the app). Not on the new-chat page, not on a phone.

## 1. What the person does

- A **Board** tab beside Files, Browser, Tasks (the `board` kind of docs/plans/panel-tabs.md). An empty tab shows a blank canvas; the first stroke creates the board.
- `/board` opens the tab; `/interview <template>` opens it with a template (4).
- **Get feedback**: one button under the canvas adds a card to the composer ("Board: 6 shapes, 5 arrows"); the model then reads the board with `board_read`.

## 2. The engine: embed Excalidraw

Chosen over extending Margin's ink (no binding, no text in shapes, months of work) and Drawesome (freehand only, unreadable to a text model, licence unchecked). Excalidraw is MIT, its data is plain JSON a model can read, and Margin already mounts React inside Svelte (`LiveLine.svelte`).

Costs: the chunk is several MB, so load it with `import()` only when the tab opens. Fonts come from `static/` via `EXCALIDRAW_ASSET_PATH`, with a no-network test. Turn off library browsing, embeds, collaboration and AI dialogs; keep local Mermaid import. Check no `eval` is needed and the brand guard stays green. The canvas is not screen-reader friendly; `board_read` text is the accessible view.

## 3. How the model sees and changes the board

Page-side tools, present only while the chat has a board.
- **`board_read`**: compact text, never raw JSON: a one-line summary, then a line per shape (`[b3] box "API gateway" at 420,180 140x60`) and arrow (`[a2] arrow "writes" b3 -> b5`). Shape text is untrusted, so it goes inside the fence from `services/ask-parts.ts`. Caps: 500 elements, 20,000 characters, "cut" said when cut. A vision model also gets a PNG (max 2,048 px a side).
- **`board_edit`**: up to 50 operations a call: add shape/text/arrow, move, relabel, `note` (red sticky for feedback). Each change on the open board is one undo step; elements carry `customData.by = "model"` with a dashed outline until touched.
- **`board_remove`**: delete and clear, a separate tool so it has its own level.

### 3b. Permissions: the same levels as connectors

The board is a built-in source `board` in the connector permission store, with levels Blocked / Needs approval / Always allow per group (Settings > Connectors > Board).

| Group | Tools | Default | Why |
|---|---|---|---|
| Read | `board_read` | Always allow | Reads the person's own board. |
| Add, move, relabel, note | `board_edit` | Always allow | A card on every note would kill an interview. |
| Delete or clear | `board_remove` | Needs approval | Removes the person's own work. |

- `board_show` is Always allow but selects the tab once per assistant run per chat. A saved-file write that timed out is read back after about 1.5 s; a later landing is still reported failed (a limit, see docs/SECURITY.md).
- Approval card names the shapes (the person's words, quoted, cut to 40 characters) or "Clear the whole board (24 shapes)?".
- **"Allow removals in this chat"** (C-420): a third button on the removal card. It covers `board_remove` and changes to the person's own shapes, in this chat only, unless `board_edit` is itself Needs approval. A `clear` removes what is on the board at that moment. Ends on another or new chat, chat delete, close or reload, or "Ask again"; memory only, never changes the Connectors level. A line above the message box says "Removals allowed in this chat" with "Ask again". Blocked wins first. Only a card that offered it can start it, for the on-screen chat that made the call. Absent at Always allow.
- "Allow everything" (`can_everything`): every non-Blocked group runs without asking.
- **Blocked always wins**: not offered, and a call is refused. The level is read fresh at each call.
- A scheduled job gets no board tools in v1.

## 4. Templates and `/interview`

Optional: a starting prompt plus an optional starter layout. Shipped: system-design interview, architecture review, flowchart/process, wireframe, brainstorm/mind map, each a folder `templates/board/<name>/prompt.md` (front matter `title`, `description`) plus optional `start.excalidraw`. An empty board offers "Start from a template"; `/interview <template>` (alone it asks which) adds the prompt as a system note in that chat and loads the layout. The system-design prompt walks requirements, scale, API, data model, high-level design, deep dives, trade-offs, calls `board_read` after each stage, gives notes, and posts a rubric at the end.

Own templates: same shape in `~/.margin/templates/board/`, read as text (prompt 8,000 characters, layout 1 MB), bad ones skipped, same name wins over shipped. "Save board as template" is later.

## 5. Saving

`board.excalidraw` in the chat folder (Excalidraw's own JSON), autosave 1 s after the last change; the store stays stdlib-only and checks only size (5 MB, images capped as attachments). Restored when the chat opens; `PanelTab` gains `'board'`. Unparseable files are kept aside as `board.bad.excalidraw`. Not versioned beyond undo.

## 6. Security

The fence for shape text; no network from the board; size caps; pasted pictures re-encoded like Ask pictures; tools gated by the connector levels. Add a "Board" section to `docs/SECURITY.md`.

## 7. Tests

Unit: summary (labels, arrows, groups, caps, fence), `board_edit`, bad file, `panel-by-chat`. One Electron spec `desktop/test/board.mjs` at 1440/1024/768/390: draw box and arrow, file saved, `board_read` returns both, reload restores, no request leaves. Stageshow cannot drive the app, so layout is checked by our e2e plus a hand-made jump check (frame and toolbar boxes sampled every animation frame while loading, panning, zooming). Permissions: Blocked removes the tool; Needs approval shows the card; "Allow everything" never overrides Blocked. Templates: shipped list, user override, bad/oversized skipped.

## 8. Risk, slices

MEDIUM (new dependency, model tools, a file in the chat folder). Slice 2 touches the permission store, so Opus security review. License CI must pass; add Excalidraw and its MIT deps to `THIRD_PARTY_NOTICES.md`.

1. **Slice 1, the board and saving** (built).
2. **Slice 2, tools, permissions, templates:** `board_read/edit/remove`, the `board` source and levels, fence, "Get feedback", templates, `/interview`, e2e with the jump check (not built).

## Later lines

Several named boards per chat; "Save board as template"; an in-app template editor.
