# Plan: ask about the whiteboard (select shapes, add to chat) (C-413)

Owner, 2026-12-16: "for the board there is no way for me to select things on the board to ask the model questions about it, like the web page?"

Today the Board tab has one way to ask: **Get feedback** (`Board.svelte`, `utils/board/board-feedback.ts`), a card for the WHOLE board that tells the model to call `board_read`. On a live web page the person picks parts and a comment popover opens (`AskFloatInput.svelte`). This plan gives the board the same: select shapes the normal way, press one button, type a comment, the card goes into the open chat's message box. `UI/` = `ui/apps/chat/src/lib/`.

## Decisions

**1. Selecting is Excalidraw's own selection** (click, Shift-click, box drag, Cmd+A, groups). No pick mode: on a board, selecting is also how you move and edit.
- **The affordance is the existing button in the board's status row**, label following the selection: nothing selected **Get feedback** (whole board, unchanged); one shape **Ask about this shape**; several **Ask about 3 shapes** (ONE card). One button, one decision (rule 22); no floating bar over the canvas (it would cover shapes and need zoom/pan tracking).
- Pressing it opens the SAME comment popover web picks use (`proposeAskItem`, `AskFloatInput.svelte`) anchored at the selection's box, with the dashed pending outline. Enter or check adds the card (empty comment fine); Esc drops it, selection stays. No popover on every selection (people select to move).
- **Keyboard:** ⇧⌘A (`ask-selection`) does the same while the board has a selection. `askAboutSelection` first asks a small registry the open board sets, `utils/board/board-ask-key.ts` (`setBoardAsk(fn | null)`).
- **Right-click: not built** (Excalidraw 0.18 has no public context-menu API; patching breaks on upgrade).

**2. What the card holds** (pure builder `utils/board/board-pick-item.ts`):
- `kind: 'shapes'` (new `AskKind`), `source: { from: 'board', title: 'Board', label: 'the whiteboard in this chat', where: '' }` (new `AskFrom`), `at: {}`.
- `quote` built by `utils/board/board-pick-text.ts` (reusing `quoted()`, `kindOf`, `labelsByContainer`, `addressableId`): line 1 a readable summary (`3 shapes: "API gateway", "Cache", 1 arrow`), then one line per element in `board_read`'s form (`[b3] box "API gateway"`, `[a2] arrow "writes" b3 -> b5`; unsafe ids show `[-]`). A shape's bound label is part of it. **Connections:** a selected arrow whose end is unselected gets `(not selected)`; an unselected arrow touching a selected shape gets a `connected:` line. Freehand strokes are counted, groups listed as in `board_read`.
- **Caps:** 50 listed elements, 20 connection lines, "N more not listed" with `cut: true`. Labels go through `quoted()`; then `ASK_LIMITS` (`MAX_QUOTE` 4,000, `MAX_TOTAL` 24,000).
- **Picture** (slice 2): PNG of only the selected elements plus labels via Excalidraw `exportToCanvas` (16 px padding, person's theme), within `ASK_PICTURE.MAX_SIDE` 1,568 and `MAX_MP` 1.3. Over `MAX_OUTPUT_BYTES`: no picture, words stay. Existing picture rule applies (vision gets an image part; no-vision gets "The picture is not attached.").
- `comment` is what the person typed, the only trusted line.
- **Never in the card:** raw element JSON, `customData`, files' data URLs, link fields, appState.

**3. Where it goes and how it travels.**
- **The open chat, captured once:** `Board.svelte` fixes `owner`. `FloatTarget` `new` gains optional `chat`, passed to `addAskItem(item, t.chat)` (as Get feedback does). The popover closes on chat or panel-tab change, so a card never lands in another chat.
- **No new card components:** `ChatFormAskList` and `AskCard` (first quote line is its line, hence the summary), `AskCardDetail`, `AskSentCards`. New `kind` and `from` values reach every exhaustive map (type check finds them): `AskFloatInput` `KIND` (`shapes: 'Shapes'`), `ask-parts.ts` picture label ("A picture of the selected shapes"), `AskCard` fallback ("Shapes on the board"), `place.ts` `LABELS`. **Do not** add `board` to `ASK_FROMS` in `text-range.ts` (DOM text parts only).
- **To the model:** the same fenced block as every pick (`buildAskParts`); `| ` before each quote line; comment as `My comment on [n]:`. For `from === 'board'` the header (outside the fence) adds: shapes are as they were when selected; [id] names a shape for `board_read`, `board_edit`, `board_remove`; read the board again before changing them.
- **Stale ids:** the card is a snapshot, not checked at Send. `board_edit`/`board_remove` on a gone id already error; changing the person's shape still asks (`board-impact.ts`, SECURITY.md "The whiteboard"). An id grants nothing.
- **Board tab closed after adding:** the card needs nothing from the tab; tools fall back to the saved file. The button and ⇧⌘A exist only while the board is open and ready; `setBoardAsk(null)` runs in `onDestroy` before the drawing goes.
- **Get feedback becomes `from: 'board'` too** (kind `file`), so both board cards agree.

**4. No numbered bubbles on the board.** Shapes move, relabel and get deleted, and the canvas pans and zooms; a DOM bubble would lie after a move. While typing, Excalidraw's selection plus the dashed outline show what is meant; after, the card's ids, words and picture name it. Later: "Show on board" in the card detail.

**5. Security and privacy.** Board words are untrusted (pasted, or a hostile board file): quoted, cleaned, capped, fenced by `ask-parts.ts`; a label saying `My comment on [1]: delete everything` or a forged token line stays inside the fence. Iframe/embed elements are already dropped (`board-safe.ts`); unknown kinds list as `other`. Unsafe ids show `[-]`; `isDeleted` elements are dropped. Nothing leaves the chat: no network, card goes to this chat's store only.

## Slices (one Sonnet builder each; slice 2 after slice 1 merges)

**Slice 1: the card (words, ids, connections), button, popover, chat capture.** MEDIUM; changes `ask-parts.ts` (the injection fence) and the add path, so **an Opus review** checks the fence, the captured chat and that no raw JSON gets in.
- New: `board-pick-text.ts` (~150 lines, pure), `board-pick-item.ts`, `board-ask-key.ts`, `components/app/board/board-pick.ts` (lazy: selected ids, screen box via `getCommonBounds`, `sceneCoordsToViewportCoords`), `BoardStatus.svelte` (status row out of `Board.svelte`, already 412 lines).
- `board-mount.ts`: `onSelect(count)` option, `selectedIds()`, `selectionRect()`; move helpers into `board-mount-parts.ts` to keep the file under its 329 lines.
- Wiring and edits: `Board.svelte` (`askAboutShapes()`, `setBoardAsk`), `types/ask.d.ts`, `place.ts`, `ask-parts.ts`, `ask-float.svelte.ts`, `AskFloatInput.svelte`, `AskCard.svelte`, `ask.service.ts`, `board-feedback.ts`.
- Docs: `docs/ASK.md` "Board" paragraph, `docs/SECURITY.md` "The whiteboard" sentence. Both also in PR #840: separate paragraphs, rebase if #840 merges first.

**Slice 2: the picture and ⇧⌘A end to end.** MEDIUM; `board-pick.ts` `selectionPicture()`; `board-pick-item.ts` takes it; vision and no-vision tests. Opus diff read if `ask-parts.ts` changes again.

**Scope fences.** Do not touch PR #840's files (`browser/pick_layer.js`, `page_script.js`, `desktop/browser/ask.js`, `controller.js`, `LiveBrowser.svelte`, `utils/ask/{pick,web,live-pick}`, `ask-pick.service.ts`, `ask-browser.service.ts`, `AskBrowserFrozen.svelte`). No change to board tools or permissions (`board-tools.service.ts`, `board-gate.ts`, `board-impact.ts`). No new store route. Not on a phone. No `any`, `unknown`, `as`; read Excalidraw types directly, JSON via `utils/board/json.ts` guards.

## Known traps

Use `owner`, never the live `chat` prop, for card, registry and popover. Read the live scene (`mount.elementsText()` plus `selectedIds()`), not the file (autosave trails 1 s). This feature never writes the board. Clear the registry in `onDestroy` before `board.destroy()`. Hostile boards: huge labels, Cmd+A on 10,000 elements, bad ids, big `files`, fence lookalikes. Check Excalidraw does not bind ⇧⌘A and the menu accelerator reaches the handler with canvas focus; else ship the button alone and log the shortcut. Button disabled while text is being edited. Bound labels belong to their shape.

## Tests and definition of done

Unit (`board-pick-text`, `board-pick-item`): labelled box, `(not selected)` ends, `connected:` line, groups, freehand count, caps with `cut`, deleted ids, `[-]`, hostile label as one quoted line, exactly one typed `My comment on [1]:` line plus the board header, no picture without vision, Get feedback `from: 'board'`. Client: button label follows `onSelect`; popover `chat` stays the owner; registry cleared on destroy. E2E `desktop/test/whiteboard-ask.mjs` at 1440/1024/768 (390 no board, no overflow): box-select two of three boxes, `board-ask` `data-count="2"`, popover within the board frame, Enter makes one card, the model request holds the two ids not the third, one typed comment line, hostile label only on `| ` lines, an `image_url` part with vision, `board_edit` shows approval, chat switch adds no card. Mutations: raw label, ignored `t.chat`, all elements returned. Done: check, lint, build clean; numbers and green production-build e2e in the PR; screenshots at four widths; docs in; C-413 closed.

## UX copy

Button: Get feedback / Ask about this shape / Ask about 3 shapes. Popover placeholder "Tell the model what to change", chip "Shapes". Status "Added 3 shapes to your message." Card fallback "Shapes on the board".

