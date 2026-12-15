# Plan: one compact top bar in browser mode (C-382, issue #776)

Owner, 2026-12-14, with a screenshot of a compact browser (a tabs row with + and window buttons, then one row with back/forward/reload, the address box, and icons for the pick tool, the panel toggle and a more menu): "make sure our top bar looks a bit structured like this so we have enough space in browser mode". The board says: do it after the Ask work is closed. Paths: `UI/` = `ui/apps/chat/src/lib/`.

## Decisions (owner, 2026-12-14)
- The tabs row is ALWAYS shown, so the page never jumps when a tab opens.
- The panel's maximize and close stay in the panel header. There is no panel toggle in row 2.
- Bookmarks go in the More menu.
- Build AFTER S9b (C-343) merges.

## Today (`main`, 72fa6c46)
- `UI/components/app/side-panel/LiveBrowser.svelte:638-704`: the chrome (`live-chrome`) stacks up to four rows: address row (`:639-657`), Ask row with the "Signed-in sites" link (`:659-671`), the in-flow Ask menu (`:673`), and the tab and bookmark strip (`:677-693`, shown only with 2+ tabs or a bookmark). Then the note lines (`:695-703`).
- The page follows the chrome: `place()` measures `live-area` (`:131`), on every frame, on a ResizeObserver on `chrome` and `area` (`:501-505`), and on a 1 s heartbeat. `desktop/test/browser-bounds.mjs:165` already proves that a 64 px row added to the chrome moves the page.
- The side panel header (`SidePanel.svelte:97-117`) is a separate row: panel tabs, Hidden/Live browser, maximize ("Fill the window", `:111`) and close.
- A menu here must be IN the chrome, not a popup: the native page sits above all chat DOM (`AskBrowserMenu.svelte:3-4`).
- The browser's own window has its own 84 px bar (`desktop/browser/controller.js:29`, `bar.html`), already two rows. Not touched.
- Heights (estimated from the classes; the builder records real ones): at 1024 and up, 83 px with one tab and 109 px with tabs or bookmarks. Below 1024 (44 px Ask row), 95 and 121 px. A second tab arriving moves the page down about 26 px: a jump.

## Decisions
1. **Two rows at 1024 px and up, fixed heights.**
   - Row 1, 28 px, `role="tablist"`: the browser tabs, then a pinned **+** (new tab: `open` with `about:blank`, focus the address box). It is always shown, so a tab the agent opens never moves the page.
   - Row 2, 32 px: Back, Forward, Reload; the address box (the star sits inside its right end); then the icon buttons **Ask** (the pick tool, opening today's in-flow Ask menu), **Key + count** (sign-ins, opens `/signins`, keeps `data-testid="signins-link"`), and **More (⋯)**.
   - Note lines and the open menus stay below row 2, in the chrome.
   - The window buttons are the panel header's maximize and close. They are not duplicated, and the panel toggle is that maximize.
2. **Behind More** (an in-flow `role="menu"` like the Ask menu; it grows the chrome and the page moves): Bookmarks (the list, which replaces the bookmark chips), Downloads (opens the Files tab at `work/downloads/`; downloads have no browser UI today, so they get no icon), plus whatever collapsed (rule 3). Only real actions go in it, never a stub.
3. **Narrow panels.** Collapse is decided by CSS container queries on the chrome, so the height is right in the first layout. In order:
   - below a 420 px panel, Forward goes into More;
   - below 360 px, Key goes into More (its row shows the count);
   - the address box never goes below 120 px.
4. **The tab overflow rule.** Each tab is 72 to 160 px: a truncated title, with its close button on hover, focus and the active tab. Past that, the strip scrolls sideways and keeps the active tab in view (`:509-513`). + stays pinned outside the scroller.
5. **Touch widths (below 1024).** There is one row of 44 px targets. The tabs row becomes a **tab-count button** in row 2, which opens the tab list in the chrome. 390 px has no side panel, so nothing changes there.
6. **Keyboard and a11y.**
   - Tabs: roving tabindex, with arrows, Home and End.
   - Row 2: two `role="toolbar"` groups, nav and actions, each with roving tabindex. The address input is its own Tab stop.
   - Every icon button has an `aria-label` and a `title` with its shortcut. The key's label is `signedInSitesLabel(n)`.
   - More has `aria-haspopup` and `aria-expanded`. Esc closes it and returns focus to the button.
7. **Measuring stays as it is.** `live-chrome` and `live-area` keep their test ids, and `place()`, the ResizeObserver, the heartbeat and the divider freeze are not changed. The rows have fixed heights, so a title loading or an icon swapping never changes the height.
8. **The pixel budget.** 65 px at 1024 and up (28 + 32 + 4 padding + 1 border), always. 53 px below 1024. Against `main` that gains 18-44 px on desktop and 42-68 px at touch widths. Against `main` after S9b, about 45/71 px, it costs ~20 px with one tab, gains ~6 px with several, and ends the jump. The PR states the measured before and after.

## What it depends on
- **S9b (C-343)** removes the Ask row and the "Signed-in sites" text and adds the key icon with a count. Build this after S9b merges, as the board says. This slice then only moves those pieces into row 2.
- **The cursor (C-387)** is drawn in S9b's overlay view, which follows the page view's bounds. It needs nothing from the chrome.
- **The status line (C-363)** is in the chat, not here.

## Tests (RED first, real numbers in the PR)
- **Unit:** `UI/utils/browser-chrome-layout.ts` holds `chromeLayout(panelWidth, touch)`, which returns which items show and which go into More. It is the same thresholds as the CSS, and the test checks it at 300 to 900 px.
- **Client:** `live-browser-chrome.svelte.test.ts` covers the roving tabindex, the labels, More's contents, and the key count.
- **ONE real-Electron e2e:** `desktop/test/browser-top-bar.mjs`, at 1440, 1024, 768 and 390.
  - It asserts that the chrome children's rects do not overlap and the chrome has no horizontal overflow.
  - It asserts the chrome height equals the budget, and that targets are at least 44 px at 768.
  - It asserts the native page bounds equal `live-area` × zoom within 1.5 px after: opening a 2nd and 3rd tab (no move at 1024 and up), opening and closing More, and a panel narrowed to 320.
  - At 390 there is no panel; that is stated as a skip.
- **Kept green, unedited:** `browser-bounds.mjs`, `browser-bounds-sequences.mjs`, `browser-divider-freeze.mjs`, `signins.mjs`, `ask-browser.mjs` and `ask-pick.mjs`.

## Risk and slices
**MEDIUM.** It is UI only, but it reshapes the area the native page is placed over. The work is one Sonnet builder and one short Opus look at the bounds e2e.
- **Slice 1 (after S9b):** the two rows, More, the collapse rules, the tab-count button, the tests, and `docs/BROWSER-AND-COMPUTER.md`.
- **Slice 2 (optional, later):** restyle the browser's own window bar (`bar.html`, 84 px) to match.

Files: `LiveBrowser.svelte:637-704` (the markup), `:677-693` (tabs and bookmarks), `:664-670` (key); a new `UI/components/app/side-panel/BrowserMoreMenu.svelte`; a new `UI/utils/browser-chrome-layout.ts` and its test; a new `desktop/test/browser-top-bar.mjs`.
