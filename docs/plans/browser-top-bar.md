# Plan: compact browser top bar with the ask button, and the S9b overlay (C-382, C-343)

Owner, 2026-12-14: "make sure our top bar looks a bit structured like this so we have enough space in browser mode". His reference shows a tabs row with + and window buttons, then one row with back/forward/reload, the address box, and icons for the pick tool, the panel toggle and ⋯.

Owner, 2026-12-15: fold S9b (the live-browser part of [floating-ask-input](floating-ask-input.md)) into this plan as one change. His screenshots ask for three things:
- The 'Ask' row and the 'Signed-in sites' text go.
- A small button next to the address box opens the small dark floating toolbar. The button is a blue cursor-arrow in a dark rounded square, the pick tool. The toolbar holds pick arrow, pencil, box, T, trash, 'Send' and X.
- The sign-ins become a single key icon with a count.

The owner's decisions in floating-ask-input.md still stand. This is a plan only, and the owner approves the build separately. Paths: `UI/` = `ui/apps/chat/src/lib/`.

## Decisions (owner, 2026-12-14 and 2026-12-15)
- The tabs row is ALWAYS shown, so the page never jumps when a tab opens.
- The panel's maximize and close stay in the panel header. There is no toggle in row 2.
- Bookmarks go in the More menu.
- S9b is folded in here, as two builder slices.

## Today (`main`, 72fa6c46)
- **The chrome** (`live-chrome`, `UI/components/app/side-panel/LiveBrowser.svelte:638-704`) stacks up to four rows:
  - the address row (`:639-657`);
  - the Ask row with the "Signed-in sites" link (`:659-671`);
  - the in-flow Ask menu (`:673`, `AskBrowserMenu`: Pick, Selected words, This whole page, An area);
  - the tab and bookmark strip (`:677-693`, only with 2+ tabs or a bookmark).
  Then come the note lines (`:695-703`), and the full-width `AskPickBar` under the page (`:725-727`).
- **The pill (#770, `UI/components/app/ask/AskPill.svelte`)** has Select, Area, Pen, Shapes, Text, Style, More (Undo, Redo, Delete), Add to chat and Done. Today it appears only on a frozen still (`AskBrowserFrozen.svelte:52`, `pill="strip"`).
- **The page follows the chrome.** `place()` (`:131`) runs on every frame, on a ResizeObserver (`:501-505`) and on a 1 s heartbeat. Any menu must be IN the chrome, because the native page covers chat DOM (`AskBrowserMenu.svelte:3-4`).
- **Heights** (estimated from the classes; the builder measures them): at 1024 and up, 83 px with one tab and 109 px with tabs or bookmarks; below 1024, 95 and 121 px. A second tab moves the page down about 26 px.

## The bar (slice 1)
1. **Two fixed rows at 1024 and up.**
   - Row 1 (28 px, `role="tablist"`) holds the tabs and a pinned **+**. The + calls `open` with `about:blank` and focuses the address box.
   - Row 2 (32 px) holds Back, Forward and Reload; the address box with the star inside; the **ask button**; the **key + count** (opens `/signins`, keeps `data-testid="signins-link"` and `signins-count`); and **More (⋯)**.
   - The ask button is a cursor-arrow icon in a dark rounded square, labelled "Ask about this page", with `aria-pressed` set while the pill is shown.
   - The panel header stays as it is.
2. **More** is an in-flow `role="menu"`. It holds Bookmarks (the list that replaces the chips), Downloads (opens the Files tab at `work/downloads/`) and whatever collapsed. Nothing in it is a stub.
3. **Narrow panels** use CSS container queries on the chrome. Below a 420 px panel, Forward goes into More; below 360 px, the key goes into More (its row shows the count). The address box keeps at least 120 px.
   - **Tabs** are 72 to 160 px each, then the strip scrolls sideways with the active tab in view. The + stays pinned.
   - **Below 1024 (touch)** there is one row of 44 px targets, and the tabs row becomes a tab-count button that opens the tab list in the chrome. 390 has no panel.
4. **The ask button opens the existing pill. It does not open a menu.** `AskBrowserMenu` is deleted. The pill shows as a compact dark strip directly under row 2, left-aligned and only as wide as its buttons, so the page moves down by its height while it is on. It gets a new `surface="live"`:
   - **Select (the arrow)** starts live pick (`pickStart`, S4b). The page stays live.
   - **Area (box), Pen and Text** freeze the page (`markupCapture`) and continue in `AskBrowserFrozen` with that tool chosen.
   - **Trash** drops the pending pick or clears the marks.
   - **Add to chat** with no marks adds the whole page as text (today's `addWholePage`). It **never sends**: the chat's Send stays the only call to the model, so the label stays "Add to chat" and is not the screenshot's "Send".
   - **X / Done / Esc** ends picking or unfreezes, and focus goes back to the ask button.
   - "Selected words" stays on ⇧⌘A and the right-click item.
   - In slice 1 a pending pick's comment still uses today's `AskPickBar`.
5. **Keyboard and labels.** The tabs row uses a roving tabindex with arrows, Home and End. Row 2 is two `role="toolbar"` groups (nav, actions), each with a roving tabindex. The address box is its own Tab stop. Every icon has an `aria-label` and a `title` with its shortcut. More has `aria-haspopup` and `aria-expanded`.
6. **Measuring is unchanged.** `live-chrome` and `live-area` keep their ids, and `place()`, the heartbeat and the divider freeze are untouched. Fixed row heights mean a title loading never shifts the page.
7. **The budget.** The chrome is 65 px at 1024 and up (28 + 32 + 4 + 1), always, and 53 px below 1024. That gains 18-44 px on desktop and 42-68 px at touch widths, and ends the jump. The pill strip adds about 40 px only while it is shown. The PR states the measured before and after.

## The S9b overlay (slice 2)
This is floating-ask-input.md decisions 3, 4 and 5, unchanged. In short:
- A pending pick or a page selection opens the comment popover in a second Margin-owned `WebContentsView`, `ask-overlay.html` with its own preload (`contextIsolation`, `sandbox`, no node).
- It is placed from the pick's rect: page CSS px × the page's zoom + `dockBounds()`, clamped and flipped. Its box is tight to the popover.
- It hides on tab switch, navigation, pick end, a stale or off-screen rect, undock, a still, or the window closing.
- IPC `ask-overlay:submit/cancel` is accepted only when the sender is the overlay, the id matches the pending id, and the text is a string of 1,000 characters or fewer. Main forwards it to the chat page, which runs `commitPick` and then `setComment`. Nothing reaches the page's webContents.
- `AskPickBar.svelte` is deleted. While picking, the pill strip shows the state.
- The pill itself stays in the chrome and is NOT moved into the overlay. Moving it would make the native surface bigger.

## What it depends on
- S9a (#785) is merged.
- The agent cursor (C-387) is drawn in slice 2's overlay, so it starts after slice 2.
- The status line (C-363) is in the chat and is independent.
- The browser's own window bar (`desktop/browser/controller.js:29`, `bar.html`, 84 px) is not touched.

## Specs and docs that mention the Ask row or menu (updated on purpose, in the slice that changes them)
- **Slice 1:**
  - `desktop/test/ask-browser.mjs` (`ask-browser` button and menu, ~40 lines from `:57`): rewrite it to the ask button and the pill.
  - `desktop/test/ask-pick.mjs:139,422,448` and `ask-pick-pixels.mjs`: start through the ask button.
  - `desktop/test/signins.mjs:85-88`: the key keeps its test ids. Check the label, not the text.
  - `ui/apps/chat/tests/client/ask-browser.svelte.test.ts`.
  - `desktop/test/ask-pill.mjs`: add `surface="live"`.
  - Docs: `docs/UI-CHANGES.md:268-269,348`, `docs/ARCHITECTURE.md:109`, `docs/ASK.md` and `docs/BROWSER-AND-COMPUTER.md`.
- **Slice 2:**
  - `ask-pick.mjs`: `ask-pick-bar` becomes the overlay, plus floating-ask-input.md 6's hostile-keys, scroll, zoom 0.8/1.5, tab-switch and pixel-read cases.
  - A new `desktop/test/ask-overlay-ipc.test.js`.
  - Docs: `docs/SECURITY.md` (one sentence), `BROWSER-AND-COMPUTER.md`, and floating-ask-input.md 3-4 marked "done here".
- **Kept green, unedited:** `browser-bounds.mjs`, `browser-bounds-sequences.mjs`, `browser-divider-freeze.mjs` and `signedin-code.mjs`.

## Tests (RED first, real numbers in each PR)
- **Unit:** `UI/utils/browser-chrome-layout.ts`, `chromeLayout(panelWidth, touch)`, checked at 300 to 900 px. `float-place.test.ts` is extended for the overlay.
- **Client:** the roving tabindex, the labels, More's contents, the key count, and the ask button toggling the pill with Esc returning focus.
- **ONE new real-Electron e2e:** `desktop/test/browser-top-bar.mjs`, at 1440, 1024, 768 and 390.
  - It asserts no overlapping chrome children, no horizontal overflow, the chrome height equal to the budget, and 44 px targets at 768.
  - It asserts the native bounds equal `live-area` × zoom within 1.5 px after: a 2nd and 3rd tab (no move at 1024 and up), More open and shut, the pill on and off, and a 320 px panel.
  - 390 is a stated skip.

## Risk and slices (one builder at a time)
- **Slice 1 (MEDIUM):** the bar, the removals, the ask button, the live pill and the tests. One Sonnet builder and one short Opus look at the bounds e2e.
- **Slice 2 (HIGH):** the overlay view, the pick-rect events, the IPC and deleting `AskPickBar`. One Sonnet builder and an Opus review covering:
  - the sender check and the id match;
  - no path to the page's webContents;
  - z-order after re-dock;
  - hiding on every trigger;
  - focus returning;
  - `ask-parts.ts` byte-identical.

**Files.** Slice 1: `LiveBrowser.svelte:637-704`, `AskPill.svelte` (the live surface), a new `BrowserMoreMenu.svelte`, a new `UI/utils/browser-chrome-layout.ts`, and deleting `AskBrowserMenu.svelte`. Slice 2: `desktop/browser/controller.js` (overlay, `placeActiveInner` re-add), `desktop/browser/ask.js:457-522` (the rect in `pickNext`, `moved`), a new `ask-overlay.html` and `ask-overlay-preload.js`, `desktop/main.js:722` (the sender check), and deleting `AskPickBar.svelte`.
