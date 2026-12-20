# Plan: compact browser top bar, ask button, and a floating ask toolbar (C-382, C-343 S9b). Slice 1 built (#796); slice 2 built (C-397, section "Built"); part 2c is next

Owner, 2026-12-14: "make sure our top bar looks a bit structured like this so we have enough space in browser mode". His screenshots, 2026-12-15: today's strip shows an 'Ask' row and a 'Signed-in sites' row; wanted: a small cursor-arrow button next to the address box that shows a small dark rounded toolbar floating over the page near its bottom (pick arrow, pencil, box, T, trash, Add to chat, close); sign-ins are a "Signed-in sites (n)" row of the vertical-dots More menu (no key icon in the bar; owner, 2026-12-15).

Plan only; the owner approves the build separately. `UI/` = `ui/apps/chat/src/lib/`.

## The picture, when done
Row 1: tabs and a +. Row 2: ← → ⟳, the address box (star inside), the arrow button, and ⋮ (last row "Signed-in sites (n)"). The live page fills the rest. The ask toolbar floats over the page when the arrow is pressed (centred, 16 px above the page's bottom); the comment popover opens beside what was picked. Nothing else between bar and page.

## Decisions (owner)
- **2026-12-14:** the tabs row is ALWAYS shown (superseded by C-401: pages are tabs of the panel's own strip, [panel-tabs](panel-tabs.md); the bar is one row); the panel's maximize and close stay in the panel header; bookmarks go in ⋮; S9b is folded in here.
- **2026-12-15:** the toolbar's last action is **Add to chat**, not Send (the chat's Send stays the only call to the model); the toolbar **floats at the bottom**, a fixed gap from the live area's bottom, never pushing the page or sitting under the bar or at the top; it is part of the native overlay (slice 2); slice 1 ships the bar and button first. floating-ask-input.md's decisions stand.

## Today (`main`, 72fa6c46)
- `live-chrome` (`LiveBrowser.svelte`) stacks up to four rows: address row, Ask row with "Signed-in sites", in-flow Ask menu, tab/bookmark strip. The full-width `AskPickBar` sits under the page.
- The pill (#770, `AskPill.svelte`) appears only on a frozen still, as a slim strip under the picture.
- The page follows `live-area` through `place()` (every frame, ResizeObserver, 1 s heartbeat). A menu must be in the chrome, because the native page covers chat DOM.
- Chrome heights: 83 or 109 px at 1024 and up, 95 or 121 px below; a second tab moves the page ~26 px.

## Slice 1: the bar and the button (MEDIUM)
- **Two fixed rows at 1024 and up.** Row 1 (28 px, `role="tablist"`): its + opens `about:blank` and focuses the address box. Row 2 (32 px): nav, address box, the **arrow button** ("Ask about this page", `aria-pressed`), **⋮** (in-flow `role="menu"`: Bookmarks, Downloads (Files at `work/downloads/`), collapsed items, and last "Signed-in sites (n)" linking `/signins`, `live-more-signins`). Chrome is 65 px always, 53 px below 1024: gains 18-44 px on desktop, 42-68 at touch widths, ends the jump.
- **Narrow panels:** decided in JS (`utils/browser-chrome-layout.ts`, measured on the bar): Forward into ⋮ below 420 px (Reload below 360 in the 44 px row); address box keeps at least 104 px; tabs 72-160 px then the strip scrolls with the active tab in view, + pinned. Below 1024 one 44 px row and tabs become a tab-count button.
- **Removed:** the Ask row, the "Signed-in sites" text, `AskBrowserMenu.svelte`. "Selected words" stays on ⇧⌘A and right-click.
- **The arrow opens today's toolbar in its current place:** the #770 pill as the slim strip at the bottom of the live area (`surface="live"`). Select starts live pick (`pickStart`); Box, pencil, T freeze the page (`markupCapture`) and continue in `AskBrowserFrozen`; Trash drops the pending pick or clears marks; Add to chat with no marks adds the whole page as text; X or Esc ends it and focus returns to the arrow; a pick's comment still uses `AskPickBar`.
- **Keyboard and labels:** tabs roving tabindex; row 2 two `role="toolbar"` groups with roving tabindex, address box its own stop; every icon has `aria-label` and a `title` with its shortcut.
- `live-chrome`, `live-area`, `place()`, the heartbeat and the divider freeze do not change.

## Slice 2: one native overlay for the toolbar and the popover (HIGH)
**Views.** `desktop/browser/overlays.js` is the single owner of the Margin views above the page: toolbar, comment popover (floating-ask-input.md 3) and C-387's cursor ([agent-cursor](agent-cursor.md)). Separate small views, each with a **tight** box (one view for both would block the page between). They load `ask-overlay.html` with own preload (`contextIsolation`, `sandbox`, no node), at the chat's zoom. IPC accepted only from that view: `ask-toolbar:tool {name}` (select/area/draw/text/trash/add/close/collapse) and `ask-overlay:submit/cancel {id, text <= 1,000}` (id must match the pending one). Main forwards to the chat page; nothing is ever sent to the page's webContents. `AskPickBar.svelte` and the live strip pill are deleted.

**The toolbar** (owner, 2026-12-15: "make sure this floating is at the bottom though you can move it anywhere"): grip, pick arrow, box select, pencil, rectangle, T, colour dot, ⋯ (Undo, Redo, Delete), Add to chat, ✕. Default spot: centred on the live area, 16 px above its bottom. Narrow panels: Add to chat becomes an icon, then T and rectangle fold into ⋯ (fits 320 px with 44 px targets); a live area under 88 px hides it. Its view is a tight box (toolbar plus an open menu); outside it clicks reach the page. A collapse button shrinks it to one 44 px arrow.

**Moving it: a drag that never loses the pointer.** The grip (left edge, 44 px at touch widths) starts `ask-toolbar:drag-start`; main grows the view to the WHOLE live area (transparent) so the pointer can never fall onto the native page; the overlay moves the toolbar clamped inside the live area with an 8 px margin. `ask-toolbar:drag-end {x, y}` re-clamps, keeps the spot, shrinks the view. A drag ends on pointerup, `lostpointercapture`, a mouseUp elsewhere (`before-mouse-event`), overlay losing focus, Esc (restores), view hidden, or a 10 s watchdog, so the full-size view can never stay. The spot is remembered globally as fractions `{fx, fy}` (`ask-toolbar.json`, validated), re-clamped on every `syncDock()`. Reset: double-click the grip or ⋯ > "Move to the bottom". Keyboard: arrows 8 px, Shift+arrows 40 px, Home resets, with a live region.

**Avoiding each other.** `float-place.ts` treats the toolbar as a no-go rect for the popover; the popover hides during a drag; the cursor is hidden while picking. Z-order page < cursor < toolbar < popover.

**Risks and fixes.** A view takes every click in its box (tight box, 12 px radius, movable and collapsible); the drag-time full-area view must always end (six triggers plus watchdog; the e2e proves the page gets a click after each); one-frame jump (layout sent before `setBounds`; 2 px allowed); a saved spot that no longer fits (fractions plus re-clamp); focus (view takes it, Esc returns it to the arrow, keys never reach the page); hidden on stale page, dialog, divider drag, tab switch, navigation, undock, panel closing, minimized window, 5 s without heartbeat; a frozen still hides the native toolbar and the DOM pill takes the same spot; `capturePage`, the pixel read and `freezeFrame` read only the page's webContents, so the overlay is never captured.

## Built (C-397, slice 2): what changed from the plan above
- **Owner, 2026-12-15:** "why is the comment field still at the bottom": the comment box opens NEXT TO the picked element, no strip or black band under the page. "I want native, not the still picture": toolbar, comment box and (part 2c) the panel's dropdowns are native views.
- One tight view per REGION (`toolbar`, `comment`) made by `overlays.js`, drawn by `ask-overlay.html`/`.js` from plain data, saying back only what `ask-overlay-ipc.js` allows; first drawn off screen to report its size. Live-phase tools: grip, Select, Area, Pen, Rectangle, Text, ink colour, ... (Delete picked block, Move to the bottom, Collapse), Add to chat, X; no Undo/Redo. Area, Pen, Rectangle, Text freeze the page into a picture where the DOM pill takes over. Steps (`tierFor`): full, small, tiny, micro (304 px with 44 px buttons).
- **Comment box anchor:** the pick layer's `rect` action returns the block's box and viewport size; the app converts so chat zoom and page zoom cannot disagree; `popoverPlace` puts it under the block (above if no room, clamped 8 px, never over the toolbar), re-asked every 120 ms so scroll moves it and a block leaving hides it.
- **Focus:** toolbar view takes the keyboard on appearing; the comment box on open; the page when it goes; X returns focus to the arrow. Hidden whenever `shown(tab)` is false and during divider drag. Agent cursor untouched (z-order page < cursor < toolbar < comment box).
- **Fixed:** the "page is hidden while this menu is open" line appeared on a live page because the picture was asked for as the page stepped aside; `menu-still.ts` now takes the picture first, and ahead on hover or focus.

## PART 2c: the panel's dropdown menus move into the same overlay (next PR, after this merges)
Owner, 2026-12-15: "I want native, not the still picture." Every dropdown over the live page is drawn by the overlay; the page is never hidden or swapped for a picture because a menu is open.
- New region kind `menu` (`{ label, rows: [{ id, label, icon, shortcut, separatorBefore, disabled }] }`, anchored to the button's rect via person-only action `overlayMenu`), same dark popover and keys, sends ONE validated `ask-overlay:choose { menu, id }`. Menus to move: + menu, views menu, narrow tab list (rows get an optional close action), the three-dots (Bookmarks a second `view`).
- Closes on outside press (`ask-overlay:outside`), Esc, a choice, chat switch, panel closing, page leaving or stale, take-over; focus returns to the opener.
- Remove `utils/menu-still.ts` and its wiring in `LiveBrowser.svelte` (`menuAside`, `menuPic`, `menuNote`, `still`, `prepare` hooks, `panelMenu.soon`) and the "page is hidden" line; keep `freezeFrame` for the divider drag; `covered` flags stay.
- Tests: `overlays.test.js` (menu regions), real-Electron `panel-menus-overlay.mjs` at 1440/1024/768 (page on screen at the same rect with a menu open; keys; focus return); update `panel-tabs.mjs` and `browser-top-bar.mjs` deliberately.

## What it depends on
S9a (#785) merged. Slice 2 shares `overlays.js` with C-387: whichever lands first creates it. C-363 status line independent. The browser's own window bar (`controller.js`, `bar.html`) is not touched.

## Specs and docs changed on purpose

Slice 1: `ask-browser.mjs`, `ask-pick.mjs`, `ask-pick-pixels.mjs`, `ask-pill.mjs` (`surface="live"`), `signins.mjs`, `ask-browser.svelte.test.ts`, and the `UI-CHANGES`, `ARCHITECTURE`, `ASK`, `BROWSER-AND-COMPUTER` docs. Slice 2: `ask-pick.mjs`, new `ask-overlay-ipc.test.js`, `SECURITY.md`, `BROWSER-AND-COMPUTER.md`, floating-ask-input.md 3-4. Unedited and green: `browser-bounds.mjs`, `browser-bounds-sequences.mjs`, `browser-divider-freeze.mjs`, `signedin-code.mjs`.

## Tests (RED first, real numbers in each PR)

Unit: `browser-chrome-layout.ts` (300-900 px), `toolbar-place.js` (default, clamps, tiers, too short, fractions, re-clamp, nudge, zoom), `ask-overlay-ipc.test.js` (incl. drag-start/drag-end with wrong sender or bad numbers), `float-place`. Client: roving tabindex, labels, ⋮ contents, arrow toggling the pill. E2E `browser-top-bar.mjs` at 1440/1024/768/390 (390 no panel, stated skip): no overlap or overflow, chrome height equals budget, 44 px at 768, native bounds match `live-area` x zoom within 1.5 px. Slice 2 e2e `ask-toolbar-drag.mjs` at 1440/1024/768 with real input (`sendInputEvent`) through `overlayState`: default spot, drag within 2 px, clamping, no lost pointer (release over chat and over the page, then the page logs a click), resize and zoom, reset and keys, persistence, popover nudge.

## Risk and slices (one builder at a time)
- **Slice 1 (MEDIUM):** one Sonnet builder, short Opus look at the bounds e2e.
- **Slice 2 (HIGH):** one Sonnet builder plus Opus review of: sender checks and name/id allowlists; no path to the page's webContents; z-order after re-dock; every hide trigger; focus returning; `ask-parts.ts` byte-identical.

**Files.** Slice 1: `LiveBrowser.svelte`, `AskPill.svelte`, new `BrowserMoreMenu.svelte`, new `browser-chrome-layout.ts`, delete `AskBrowserMenu.svelte`. Slice 2: `controller.js` (`syncDock`, `placeActiveInner`), `ask.js` (pick rect, `moved`), new `overlays.js`, `toolbar-place.js`, `ask-overlay.html` and preload, `main.js` (sender checks), delete `AskPickBar.svelte`.
