# Plan: compact browser top bar, ask button, and a floating ask toolbar (C-382, C-343 S9b)

Owner, 2026-12-14: "make sure our top bar looks a bit structured like this so we have enough space in browser mode". His screenshots, 2026-12-15:
- today's browser strip shows an 'Ask' row and a 'Signed-in sites' row;
- wanted: a small cursor-arrow button next to the address box, which shows a small dark rounded toolbar floating over the page near its bottom (pick arrow, pencil, box, T, trash, Add to chat, close);
- the sign-ins become one key icon with a count.

This is a plan only, and the owner approves the build separately. Paths: `UI/` = `ui/apps/chat/src/lib/`.

## The picture, when done
1. **Row 1:** the tabs and a +.
2. **Row 2:** ← → ⟳, the address box (with the star in it), the arrow button, the key + count, and ⋯.
3. **The live page** fills the rest.
4. **The ask toolbar** floats over the page when the arrow is pressed: centred, 16 px above the page's bottom edge. The comment popover opens beside what was picked.

Nothing else sits between the bar and the page.

## Decisions (owner)
- **2026-12-14:**
  - The tabs row is ALWAYS shown, so the page never jumps when a tab opens.
  - The panel's maximize and close stay in the panel header. There is no toggle in row 2.
  - Bookmarks go in ⋯.
  - S9b is folded in here.
- **2026-12-15:**
  - The toolbar's last action is **Add to chat**, not Send, because the chat's Send stays the only call to the model.
  - The toolbar **floats over the page at the bottom**: centred, a fixed gap from the bottom edge of the live area. It never pushes the page and never sits under the bar or at the top.
  - It is part of the native overlay (slice 2).
  - Slice 1 ships the bar and the button first.
- floating-ask-input.md's decisions still stand.

## Today (`main`, 72fa6c46)
- **The chrome** (`live-chrome`, `LiveBrowser.svelte:638-704`) stacks up to four rows: the address row (`:639-657`), the Ask row with "Signed-in sites" (`:659-671`), the in-flow Ask menu (`:673`) and the tab/bookmark strip (`:677-693`). The full-width `AskPickBar` sits under the page (`:725-727`).
- **The pill (#770, `UI/components/app/ask/AskPill.svelte`)** appears only on a frozen still, as a slim strip under the picture (`AskBrowserFrozen.svelte:52`, `pill="strip"`, `AskPill.svelte:287`).
- **The page follows `live-area`** through `place()` (`:131`): every frame, a ResizeObserver (`:501-505`) and a 1 s heartbeat. A menu must be in the chrome, because the native page covers chat DOM.
- **Heights** (estimated; measured in the PR): 83 or 109 px at 1024 and up, 95 or 121 px below 1024. A second tab moves the page down about 26 px.

## Slice 1: the bar and the button (MEDIUM)
- **Two fixed rows at 1024 and up.**
  - Row 1 is 28 px, `role="tablist"`. Its + calls `open` with `about:blank` and focuses the address box.
  - Row 2 is 32 px: nav, the address box, the **arrow button** ("Ask about this page", `aria-pressed`), the **key + count** (opens `/signins`; keeps `signins-link`/`signins-count`), and **⋯**.
  - ⋯ is an in-flow `role="menu"`: Bookmarks, Downloads (Files at `work/downloads/`), and whatever collapsed.
  - The chrome is 65 px always, 53 px below 1024. That gains 18-44 px on desktop and 42-68 px at touch widths, and ends the jump.
- **Narrow panels.** CSS container queries decide what fits: Forward goes into ⋯ below 420 px, the key below 360 px, and the address box keeps at least 120 px. Tabs are 72-160 px, then the strip scrolls with the active tab in view, and the + stays pinned. Below 1024 there is one 44 px row, and the tabs become a tab-count button.
- **Removed:** the Ask row, the "Signed-in sites" text and `AskBrowserMenu.svelte`. "Selected words" stays on ⇧⌘A and the right-click item.
- **The arrow button opens today's toolbar in its current place:** the #770 pill as the slim strip at the bottom of the live area, the way a still shows it, with a new `surface="live"`.
  - Select starts live pick (`pickStart`).
  - Box, pencil and T freeze the page (`markupCapture`) and go on in `AskBrowserFrozen`.
  - Trash drops the pending pick or clears the marks.
  - Add to chat with no marks adds the whole page as text.
  - X or Esc ends it, and focus goes back to the arrow.
  - A pick's comment still uses `AskPickBar`.
- **Keyboard and labels.** Tabs use a roving tabindex. Row 2 is two `role="toolbar"` groups with a roving tabindex, and the address box is its own stop. Every icon has an `aria-label` and a `title` with its shortcut.
- `live-chrome`, `live-area`, `place()`, the heartbeat and the divider freeze do not change.

## Slice 2: one native overlay for the toolbar and the popover (HIGH)
**Views.** `desktop/browser/overlays.js` is the single owner of the Margin views above the page: the toolbar, the comment popover (floating-ask-input.md 3) and C-387's cursor (`docs/plans/agent-cursor.md`, which plans `overlays.js` for this).
- They are separate small views, each with a **tight** box. One view covering both the toolbar and the popover would block the page between them.
- Toolbar and popover load `ask-overlay.html` with their own preload (`contextIsolation`, `sandbox`, no node), and their zoom is the chat's.
- IPC is accepted only when the sender is that view:
  - `ask-toolbar:tool {name}`, where name is one of select/area/draw/text/trash/add/close/collapse;
  - `ask-overlay:submit/cancel {id, text ≤ 1,000}`, where the id must match the pending one.
- Main forwards these to the chat page, which runs slice 1's handlers. Nothing is ever sent to the page's webContents.
- `AskPickBar.svelte` and the live strip pill are deleted.

**Where the toolbar sits.**
- Horizontally centred on the live area, its bottom edge 16 px above the live area's bottom (in window px: `dockBounds()` × the chat zoom, like the cursor).
- Width = min(its natural width, the live area − 16 px). Below that, Add to chat becomes an icon, then T folds away; T is still in the frozen pill.
- At 320 px with 44 px targets the six buttons need about 292 px, which fits.
- With a live area shorter than 88 px it hides, the arrow stays pressed, and Esc still works.

**Not hiding the page's own bottom controls.**
- (a) When the pointer comes within 24 px of the toolbar (pick mode already sees page pointer moves in main), or when a pending pick sits under it, the toolbar slides to the **top** of the live area. It comes back when the pointer leaves the bottom 120 px. It jumps instead under reduced motion.
- (b) A collapse button at its left end shrinks it to one 44 px round arrow button at the same bottom-centre spot, and pressing that expands it again.
- No drag handle: dragging across native views loses the pointer, which is the divider bug from C-322.

**Avoiding each other.**
- `float-place.ts` gets the toolbar's box as a no-go rect, so the popover flips above the pick rather than overlap it.
- The cursor is hidden while picking (agent-cursor 4), and the toolbar exists only in ask mode, so the two never show together.
- Z-order is page < cursor < toolbar < popover, re-added after every `placeActiveInner`.

**Real risks, each with its fix.**
- **Hit-testing.** A view takes every click in its box, the transparent rounded corners included, and the page under it gets no hover. Fixes: a tight box, a 12 px radius, and the move-up and collapse rules above.
- **Focus and keyboard.** Showing the toolbar focuses its view, the arrows walk it, and it is read as "Ask tools". Esc or close returns focus to the chat's arrow button. Keys typed in it never reach the page (floating-ask-input.md 3's hostile-page test).
- **Hidden** on:
  - a stale page (`staleHidden`, #772), a dialog (`covered`), the divider drag (`stepped`, and the freeze picture never includes it);
  - a tab switch, navigation, undock, the panel closing, the window being minimized or hidden, and 5 s with no heartbeat.
- **A frozen still** hides the native toolbar, and the DOM pill shows at the same bottom-centre spot in the same frame.
- **Stale placement during scroll or zoom.** The toolbar is anchored to the view, not the page, so only a resize moves it. It is re-placed in `syncDock()`.
- **Capture.** `capturePage`, the pixel read and `freezeFrame` read the page's webContents only, so the overlay is never in them.

## What it depends on
- S9a (#785) is merged.
- Slice 2 shares `overlays.js` with C-387. Whichever lands first creates it, and the other reuses it. It is never built twice.
- The status line (C-363) is independent.
- The browser's own window bar (`controller.js:29`, `bar.html`) is not touched.

## Specs and docs that mention the Ask row, menu or pick bar (changed on purpose)
- **Slice 1:**
  - `desktop/test/ask-browser.mjs` (the button and menu, from `:57`);
  - `ask-pick.mjs:139,422,448`, `ask-pick-pixels.mjs`, `ask-pill.mjs` (`surface="live"`) and `signins.mjs:85-88`;
  - `ui/apps/chat/tests/client/ask-browser.svelte.test.ts`;
  - `docs/UI-CHANGES.md:268-269,348`, `docs/ARCHITECTURE.md:109`, `docs/ASK.md` and `docs/BROWSER-AND-COMPUTER.md`.
- **Slice 2:**
  - `ask-pick.mjs`: `ask-pick-bar` becomes the overlay, plus floating-ask-input.md 6's hostile-keys, scroll, zoom 0.8/1.5, tab-switch and pixel-read cases.
  - A new `ask-overlay-ipc.test.js`.
  - `docs/SECURITY.md`, `BROWSER-AND-COMPUTER.md`, and floating-ask-input.md 3-4 marked as done here.
- **Unedited and green:** `browser-bounds.mjs`, `browser-bounds-sequences.mjs`, `browser-divider-freeze.mjs` and `signedin-code.mjs`.

## Tests (RED first, real numbers in each PR)
- **Unit:**
  - `UI/utils/browser-chrome-layout.ts` (which items fit, 300-900 px);
  - `desktop/browser/toolbar-place.js` (bottom-centre, clamp, the width tiers, too short → hidden, move-up rule, zoom 0.8/1.5);
  - `float-place` with the no-go rect.
- **Client:** the roving tabindex, the labels, ⋯'s contents, the key count, and the arrow toggling the pill with Esc returning focus.
- **ONE new real-Electron e2e:** `desktop/test/browser-top-bar.mjs`, at 1440, 1024, 768 and 390 (390 has no panel; a stated skip).
  - It asserts no overlapping chrome, no horizontal overflow, the chrome height equal to the budget, and 44 px targets at 768.
  - It asserts the native bounds match `live-area` × zoom within 1.5 px after: 2-3 tabs, ⋯, the pill, and a 320 px panel.
  - In slice 2 it also asserts: the toolbar box is centred and 16 px off the bottom, inside the live area, and never intersects the popover; and it moves up when the pointer comes near.

## Risk and slices (one builder at a time)
- **Slice 1 (MEDIUM):** one Sonnet builder and a short Opus look at the bounds e2e.
- **Slice 2 (HIGH):** one Sonnet builder and an Opus review covering:
  - the sender checks and the name/id allowlists;
  - no path to the page's webContents;
  - z-order after re-dock;
  - every hide trigger;
  - focus returning;
  - `ask-parts.ts` byte-identical.

**Files.** Slice 1: `LiveBrowser.svelte:637-727`, `AskPill.svelte`, a new `BrowserMoreMenu.svelte`, a new `UI/utils/browser-chrome-layout.ts`, and deleting `AskBrowserMenu.svelte`. Slice 2: `controller.js` (`syncDock` `:297-340`, `placeActiveInner`), `ask.js:457-522` (the pick rect, `moved`), new `overlays.js`, `toolbar-place.js`, `ask-overlay.html` and its preload, `main.js:722` (sender checks), and deleting `AskPickBar.svelte`.
