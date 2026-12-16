# Plan: compact browser top bar, ask button, and a floating ask toolbar (C-382, C-343 S9b). Slice 1 built (#796); slice 2 built (C-397, this file's section "Built"); part 2c is next

Owner, 2026-12-14: "make sure our top bar looks a bit structured like this so we have enough space in browser mode". His screenshots, 2026-12-15:
- today's browser strip shows an 'Ask' row and a 'Signed-in sites' row;
- wanted: a small cursor-arrow button next to the address box, which shows a small dark rounded toolbar floating over the page near its bottom (pick arrow, pencil, box, T, trash, Add to chat, close);
- the sign-ins are a "Signed-in sites (n)" row of the vertical-dots More menu (no key icon in the bar; owner, 2026-12-15).

This is a plan only, and the owner approves the build separately. Paths: `UI/` = `ui/apps/chat/src/lib/`.

## The picture, when done
1. **Row 1:** the tabs and a +.
2. **Row 2:** ← → ⟳, the address box (with the star in it), the arrow button, and ⋮ (the sign-ins are its last row, "Signed-in sites (n)").
3. **The live page** fills the rest.
4. **The ask toolbar** floats over the page when the arrow is pressed: centred, 16 px above the page's bottom edge. The comment popover opens beside what was picked.

Nothing else sits between the bar and the page.

## Decisions (owner)
- **2026-12-14:**
  - The tabs row is ALWAYS shown, so the page never jumps when a tab opens. (Superseded by C-401: the pages are tabs of the panel's own strip, [panel-tabs](panel-tabs.md); the bar is one row.)
  - The panel's maximize and close stay in the panel header. There is no toggle in row 2.
  - Bookmarks go in ⋮.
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
  - Row 2 is 32 px: nav, the address box, the **arrow button** ("Ask about this page", `aria-pressed`), and **⋮** (its last row is "Signed-in sites (n)", the link to `/signins`: `live-more-signins`).
  - ⋮ is an in-flow `role="menu"`: Bookmarks, Downloads (Files at `work/downloads/`), and whatever collapsed.
  - The chrome is 65 px always, 53 px below 1024. That gains 18-44 px on desktop and 42-68 px at touch widths, and ends the jump.
- **Narrow panels.** What fits is decided in JS (`utils/browser-chrome-layout.ts`, measured on the bar, not CSS container queries): Forward goes into ⋮ below 420 px (and Reload below 360 px in the 44 px row), and the address box keeps at least 104 px. The sign-ins are always a ⋮ row, never in the bar. Tabs are 72-160 px, then the strip scrolls with the active tab in view, and the + stays pinned. Below 1024 there is one 44 px row, and the tabs become a tab-count button.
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

**The toolbar (owner, 2026-12-15: "make sure this floating is at the bottom though you can move it anywhere").** From left to right it has a grip, pick arrow, box select, pencil, rectangle, T, a colour dot, ⋯ (Undo, Redo, Delete), Add to chat and ✕. That is the #770 pill's set.
- **Default spot:** horizontally centred on the live area, its bottom edge 16 px above the live area's bottom (window px = `dockBounds()` × the chat zoom).
- **Narrow panels:** width = min(its natural width, the live area − 16 px). Below that, Add to chat becomes an icon, then T and the rectangle fold into ⋯. At 320 px with 44 px targets it still fits.
- A live area shorter than 88 px hides it. The arrow stays pressed and Esc still works.
- **The tight box:** the view is the toolbar's box, plus an open colour or ⋯ menu while it is open. Menus open upward when there is no room below. Outside that box every click and hover goes to the page.
- A collapse button shrinks the toolbar to one 44 px arrow button at the same spot, and pressing that expands it again.
- The earlier "slide to the top when the pointer comes near" rule is dropped: the person places it.

**Moving it: a drag that never loses the pointer.**
- **The grip** is the toolbar's left edge: a 6-dot grip, `cursor: grab` (`grabbing` while held), 44 px tall at touch widths, labelled "Move the ask toolbar".
- **Start:** pointerdown on the grip sends `ask-toolbar:drag-start`. In the same tick main grows the toolbar view to the WHOLE live area, with a transparent background. The overlay page draws the toolbar at the same screen spot, because it always lays the toolbar out in live-area coordinates that main sends before the `setBounds`. The grip also calls `setPointerCapture`. While the drag runs, the page gets no input, and that is the point: the pointer can never fall onto the native page.
- **Move:** the overlay moves the toolbar itself on each pointermove, clamped inside the live area with an 8 px margin. Because the live area starts below the chrome, the toolbar can never go under the address bar or off screen.
- **End:** one `ask-toolbar:drag-end {x, y}`. Main re-clamps the numbers, keeps the position and shrinks the view back to the tight box at the new spot. Any of these ends the drag:
  - pointerup or `lostpointercapture` in the overlay;
  - a `before-mouse-event` mouseUp on the chat's or the page's webContents (the pointer was released outside the live area);
  - the overlay losing focus, Esc (which puts the toolbar back where the drag started);
  - the view being hidden, or a 10 s watchdog.
  A drag can never leave the full-size view in place.
- **Remembered globally,** not per chat. It is about the panel's layout, and a per-chat spot would make the toolbar jump on every chat switch. It is stored in main as the toolbar centre in fractions of the live area (`ask-toolbar.json`, `{fx, fy}` in 0..1, validated on read), so it keeps its place in proportion. It is re-clamped on every `syncDock()`: panel drag, window resize, zoom, maximize.
- **Reset:** double-clicking the grip, or ⋯ → "Move to the bottom", puts it back at the default spot and clears the saved position.
- **Keyboard:** with the grip focused, the arrows move it 8 px and Shift+arrows 40 px, clamped the same way; Home resets it. A polite live region says "Moved" or "Back at the bottom".

**Avoiding each other.**
- `float-place.ts` gets the toolbar's box as a no-go rect, so the popover flips or shifts rather than overlap it. The popover is hidden during a drag and re-placed on drop. A drop or keyboard move that would cover the popover's box is nudged to the nearest clear spot.
- The cursor is hidden while picking (agent-cursor 4), and the toolbar exists only in ask mode, so the two never show together.
- Z-order is page < cursor < toolbar < popover, re-added after every `placeActiveInner`.

**Real risks, each with its fix.**
- **Hit-testing.** A view takes every click in its box, the transparent rounded corners included, and the page under it gets no hover. Fixes: a tight box (toolbar plus open menu only), a 12 px radius, and the person can move or collapse the toolbar off whatever it hides.
- **The drag-time full-area view** blocks the page on purpose, so it must always end. That is why there are six end triggers and a watchdog, and the e2e proves the page gets a click after every kind of drop.
- **A one-frame jump** when the view grows or shrinks. Fix: main sends the layout before `setBounds`. The e2e allows 2 px.
- **A saved spot that no longer fits** (a smaller window, a narrower panel, another zoom): fractions plus a re-clamp on every `syncDock()`, so it is never off screen.
- **Focus and keyboard.** Showing the toolbar focuses its view, the arrows walk it, and it is read as "Ask tools". Esc or close returns focus to the chat's arrow button. Keys typed in it never reach the page (floating-ask-input.md 3's hostile-page test).
- **Hidden** on:
  - a stale page (`staleHidden`, #772), a dialog (`covered`), the divider drag (`stepped`, and the freeze picture never includes it);
  - a tab switch, navigation, undock, the panel closing, the window being minimized or hidden, and 5 s with no heartbeat.
- **A frozen still** hides the native toolbar, and the DOM pill shows at the same bottom-centre spot in the same frame.
- **Stale placement during scroll or zoom.** The toolbar is anchored to the view, not the page, so only a resize moves it. It is re-placed in `syncDock()`.
- **Capture.** `capturePage`, the pixel read and `freezeFrame` read the page's webContents only, so the overlay is never in them.

## Built (C-397, slice 2): what changed from the plan above
- **Owner, 2026-12-15:** "why is the comment field still at the bottom": the comment box opens NEXT TO the picked element, the hint is a small floating label, and there is no strip or black band under the page. "I want native, not the still picture": the toolbar and the comment box are native views, and (part 2c, below) so are the panel's dropdowns.
- **Views.** One view per REGION (`toolbar`, `comment`), each tight (a view takes every click in its box). They are made by `desktop/browser/overlays.js`, drawn by `ask-overlay.html`/`ask-overlay.js` from plain data (`{ kind, content, layout }`), and say back only what `ask-overlay-ipc.js` allows. A region is drawn once off the window's screen so its page can report its size (a view that is not on a window does not lay out), then placed from that size. The toolbar's own menus (ink colour, ...) are drawn inside its view and grow it (the view holds everything drawn; the toolbar's offset inside it is reported).
- **The toolbar's tools in the live phase:** grip, Select, Area, Pen, Rectangle, Text, ink colour, ... (Delete the picked block, Move to the bottom, Collapse), Add to chat, X. Undo and Redo are not offered (a live page has no marks), and Area, Pen, Rectangle and Text freeze the page into a picture as before, where the DOM pill (now floating over the picture like on any picture, `pill="strip"` is gone) takes over and the native toolbar steps aside.
- **Steps.** `ask-overlay-core.js` `tierFor`: full, small (Add to chat an icon), tiny (Rectangle and Text in ...), micro (Area and Pen too: fits 304 px with 44 px buttons).
- **The comment box's anchor.** The pick layer's new `rect` action returns the block's box in the page's viewport (CSS px) with the viewport size; the app converts with `pageRect x (page area width / viewport width)`, so chat zoom and page zoom cannot disagree, then `toolbar-place.js` `popoverPlace` puts it under the block (left edges aligned), above when there is no room, clamped with 8 px, and never over the toolbar. It is asked again every 120 ms while the box is open, so a scroll moves the box and a block that leaves the area hides it.
- **Focus.** The toolbar's view takes the keyboard when it appears (arrows walk its buttons; Esc closes a menu, then leaves the tools); the comment box takes it when it opens; when the box goes the keyboard goes back to the page so its own Escape works; the X returns the focus to the chat's arrow button.
- **Hidden** whenever `shown(tab)` is false (no dock, stale, covered by a dialog, a frozen picture, taken over, minimised) and during the divider drag and the menu still (the page is undocked then).
- **Agent cursor.** Untouched. z-order page < cursor < toolbar < comment box (`overlays.sync()` after `cursorSync()`).
- **Menus' still picture: the "page is hidden while this menu is open" line** appeared on a live, loaded page because the picture was asked for at the same moment the page stepped aside (`undock` moves the page view to another window and the capture came back empty). Fixed in `menu-still.ts`: the picture is taken first, and ahead on hover or focus of a button that opens a menu.

## PART 2c: the panel's dropdown menus move into the same overlay (next PR, after this one merges)
Requirement (owner, 2026-12-15): "I want native, not the still picture." Every dropdown over the live page is drawn by the overlay, and the live page is never hidden or swapped for a picture because a menu is open.
- **A new region kind `menu`.** Content: `{ label, rows: [{ id, label, icon, shortcut, separatorBefore, disabled }] }`, anchored to the button's rectangle (the chat page measures it and sends it with the items through a person-only action, `overlayMenu`). The overlay draws the same dark rounded popover as today (icon, label, right-aligned shortcut, a thin separator), the roving focus and keys (arrows, Enter, Space, Esc, Home/End, type-to-find), and sends back ONE validated message, `ask-overlay:choose { menu, id }` (the id must be one the app was given). The region's box is placed by `toolbar-place.js` (below the anchor, flipped above, clamped, right-aligned to the button).
- **Menus to move:** the + menu, the views menu, the narrow tab list (it has a close button per row: rows get an optional trailing action), the browser's three-dots menu (Bookmarks is a second list: a `view` in the same region), and the toolbar's own menus if they are not already in the overlay (they are).
- **Closing:** an outside press (the page's own clicks reach the page; the overlay sends `ask-overlay:outside` for a press on the chat page via `before-mouse-event` on the chat's web contents and the page's), Esc, a choice, a chat switch, the panel closing, the page leaving or going stale, and take-over; focus returns to the opener button.
- **Remove:** `utils/menu-still.ts` and its wiring in `LiveBrowser.svelte` (`menuAside`, `menuPic`, `menuNote`, `still`, the `prepare` hooks and `panelMenu.soon`), the "The page is hidden while this menu is open." line, and the `freezeFrame` use for menus. Keep `freezeFrame` for the divider drag.
- **Nesting with the divider freeze:** the `covered` flags stay as they are; a menu region is hidden like the toolbar when the page is not on screen.
- **Tests:** `overlays.test.js` (menu regions: placement, choose only for given ids, closing triggers), a real-Electron `desktop/test/panel-menus-overlay.mjs` at 1440/1024/768 (the live page is on screen and at the same rectangle with a menu open; keys; focus return), and the existing `panel-tabs.mjs` and `browser-top-bar.mjs` updated deliberately.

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
  - `desktop/browser/toolbar-place.js` (default bottom-centre, clamp on all four edges, the width tiers, too short → hidden, fractions ↔ px, re-clamp after a resize, nudge off the popover box, zoom 0.8/1.5); `ask-overlay-ipc.test.js` also covers `drag-start`/`drag-end` (wrong sender, non-finite or out-of-range numbers, an end without a start);
  - `float-place` with the no-go rect.
- **Client:** the roving tabindex, the labels, ⋮'s contents (the sign-ins row with its count), and the arrow toggling the pill with Esc returning focus.
- **ONE new real-Electron e2e:** `desktop/test/browser-top-bar.mjs`, at 1440, 1024, 768 and 390 (390 has no panel; a stated skip).
  - It asserts no overlapping chrome, no horizontal overflow, the chrome height equal to the budget, and 44 px targets at 768.
  - It asserts the native bounds match `live-area` × zoom within 1.5 px after: 2-3 tabs, ⋮, the pill, and a 320 px panel.
- **Slice 2 e2e:** `desktop/test/ask-toolbar-drag.mjs`, real Electron at 1440, 1024 and 768 (390 has no panel; a stated skip). It drives real input with `sendInputEvent` and asserts state and geometry through a person-side `overlayState` action ({view bounds, toolbar box, dragging, saved fx/fy}):
  - **The default:** the toolbar is centred, 16 px off the bottom of the live area, and the view equals the tight box.
  - **A drag to a point:** the box lands there within 2 px. During the drag the view equals the live area; after the drop it is tight again.
  - **Clamping:** a drag past each edge, and up over the address bar, stays inside the live area with the 8 px margin.
  - **No lost pointer:** the pointer is released over the chat (outside the live area) and over the native page area. The drag ends both times, the view shrinks, and the hostile fixture page then logs a click at a point outside the toolbar.
  - **Resize:** narrowing the panel to 320, shrinking the window and zooming to 0.8/1.5 keep it inside.
  - **Reset and keyboard:** a double-click on the grip resets it, the grip's arrows move it 8 px and 40 px, and Home resets it.
  - **Persistence and the popover:** the spot survives closing and reopening the panel and switching chats. A drop on the popover is nudged clear (no intersection).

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
