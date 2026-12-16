# The side panel as one tab strip (slice 1 built: C-401, PR #824; the Board kind arrives with the whiteboard)

Owner, 2026-12-15: "where the browser tab is, you can let it open a board, or a file or etc.." and "like this at the top here. If we open a new tab it goes there, new board continues, so when you press plus it asks, under a dropdown menu, whether it is a board, tab, etc." Then, circling the last button of the top row: "the files context etc.. will sit inside this button I have given you". Paths: `UI/` = `ui/apps/chat/src/lib/`.

## Decisions (owner, 2026-12-15)
1. **Views:** a view chosen from the views button opens as a closable tab in the strip.
2. **The views button** holds the system views (Files, Tasks, Context, Logs, Runs) and does one job. Pressing it opens the menu, picking a view opens that view as a tab, and pressing it again or Esc closes the menu. The strip shows by default only what the person works with: browser pages, boards, and files they opened.
3. **The + menu** is a simple dropdown, as in the owner's reference: rows of an icon, a label and a right-aligned shortcut, with a thin separator above the last row. It lists only what exists: Browser tab, Board, then File.... There are no sub-menus and no pickers in it.
4. **Hidden browser** lives in the browser's three-dots menu, not in the views menu.
5. **All the panel's dropdowns FLOAT over the page and push nothing** (owner, 2026-12-15, on the first build: "why is a dropdown menu pulling the content down, doesn't make sense"; a dark rounded dropdown with icon, label, right-aligned shortcut and a thin line, floating over the content). This covers the +, the views button, the narrow tab list and the browser's three-dots menu. The native page covers anything the chat page draws, so while one is open over a browser tab the page is shown as a STILL picture (the divider drag's `freezeFrame`, `utils/menu-still.ts`) and the menu is plain page content above it (section 2). This replaces the first plan's in-flow menus.
6. Agent-opened browser tabs go at the end of the strip. Drag to reorder and a recent-files list in + are later lines.

## Today (`main`, 81612695)
- The panel header (`UI/components/app/side-panel/SidePanel.svelte:104-124`) has fixed tabs: Files, Browser, Tasks, Context, Logs, plus Runs on a run's chat. It also has "Hidden browser" (on Browser only), maximize and close. Option+Cmd+1-6 open them.
- The Browser tab has its own bar (`LiveBrowser.svelte:570`): row 1 holds the page tabs and a + (`browser/BrowserTabsRow.svelte`), row 2 is the address row (`browser/BrowserBar.svelte`). Below 1024 px they share one 44 px row with a tab-count button.
- Per chat (`UI/stores/panel-by-chat.ts`, `Margin.panelByChat`): open, tab, file, PDF page and scroll. A picture or PDF from an attachment is memory-only. Browser tabs are owned by the desktop (`desktop/browser/chat-tabs.js`, `chat-views.js`, `browser-tabs.json`).
- Note: `Margin.sidePanelTab` is already gone (removed at start since #791). The migration below is from the per-chat record, not from that key.

## 1. The model
- The panel's top row is ONE strip, left to right: the open tabs, a **+**, then maximize, close and the **views button** (the circled icon, last).
- A tab is `{ kind, id }`. Kinds: `browser` (a live page; the id is the desktop's tab id), `board` (one per chat, per chat-whiteboard.md), `file` (a path in the chat's folder, with its page/scroll), `doc` (an attachment picture or PDF, memory-only), and the system views `files`, `tasks`, `context`, `logs` and `runs`.
- **Two menus, kept distinct:**
  - **+** opens something NEW: Browser tab, Board, File....
  - The **views button** opens a system view: Files, Tasks, Context, Logs, and Runs (on a run's chat only).
- A view tab is single-instance: picking it again selects it. It closes with its x like any tab, and its tab is an icon plus a name.
- The views button never toggles the panel: Cmd+J and close do that. It sits in the panel's row, so it exists only while the panel is open. With the panel closed, Option+Cmd+1-6 still open the panel straight onto that view, and Option+Cmd+2 becomes "Browser": the last browser tab, or a new one.
- **Hidden browser** (the one scheduled jobs use) becomes a row in the browser's three-dots menu (`BrowserMoreMenu.svelte`). Today's header button (`SidePanel.svelte:115-117`) goes, and its picture view (BrowserPeek) shows in the browser tab's place until the person goes back.
- **The browser's own row 1 goes away.** Its pages are browser tabs in the panel strip. `BrowserTabsRow.svelte` becomes the generic `PanelTabsRow.svelte` (it keeps the roving tabindex, Delete to close, active tab in view, + pinned). Row 2 (the address row, `BrowserBar`) shows only while the active tab is a browser page. Board and file tabs bring their own toolbar (the board's is Excalidraw's; a file keeps FileViewer's), and the views have none.
- **Empty state.** When a chat has no tabs (a first-time person, or the last tab was closed), the panel shows the + choices as rows (Browser tab, Board once it exists, File...) and one line: "Files, Tasks and Context are under [views icon]". The panel is never blank. Closing the last tab leaves the panel open on this state.

## 2. The menus
- **The + menu rows:**

  | Row | What it does | Shortcut |
  |---|---|---|
  | Browser tab | a new tab on `about:blank`, focus in the address box | Option+Cmd+T |
  | Board | opens or selects the chat's one board | Option+Cmd+B |
  | separator | | |
  | File... | opens (or selects) the Files view tab; picking a row there opens that file as its own tab | Option+Cmd+1 |

  The Board row comes with the board kind (slice 2). Until then the menu has two rows, and no row is ever a stub.
- **Built as:** the + menu is Browser tab and File... (no Board row until the board exists, `BOARD_READY` in `stores/panel-tabs.ts`); the views menu is Option+Cmd+0; the desktop app's `tabs` reply now also says which chat the list is for (`chat`), so a list read while the chat was changing is never taken for the new chat's. Option+Cmd+B is not bound yet (it comes with the Board row).
- **Shortcuts, checked against `UI/constants/shortcut-registry.ts` and `desktop/main.js`:**
  - The suggested Shift+Cmd+B is taken by "Show Agent Browser" (`main.js:201`), and Shift+Cmd+F by "Focus the message box". So both stay in the side panel's Option+Cmd family.
  - Option+Cmd+T, Option+Cmd+B and Option+Cmd+0 (the views menu) are free in both places. Option+Cmd+1 is the existing Files key.
  - Cmd+T stays the desktop menu's New Tab for the Agent browser window, and its behaviour is not changed here.
- **Keyboard:** both menus are `role="menu"` with the roving focus `BrowserMoreMenu` uses. Enter, Space or Down opens a menu, the arrows walk it, and Esc or the button again closes it and returns focus to the button. Only one menu is open at a time.
- **Where they open, and how the page stays honest.** Each menu is an absolutely positioned dark popover under the strip (own shadow, nothing moves: the strip, the page area and `place()`'s inputs keep their size). Over a BROWSER tab the live page is a native view above the whole chat page, so on open `utils/menu-still.ts` asks the desktop app for a picture of the page (`freezeFrame`, asked BEFORE the page steps aside), the page steps aside at once (`undock` with `keepPick`, so Pick stays), and the picture is shown in the page area under the menu the moment it arrives. On close the page is placed again at the same rectangle and only then does the picture go. A failed or refused capture (a loading page, a dialog) leaves the area blank and says "The page is hidden while this menu is open." for as long as the menu is open. Esc, an outside press, a choice, a chat switch and the panel closing all close the menu. A frozen Ask picture is already a still, so nothing is captured then. One menu at a time, the three-dots menu included. Other tabs (file, view, empty state) have no native page: the popover simply floats. The toolbar's own menus are the next part (the floating toolbar, `docs/plans/browser-top-bar.md` slice 2) and are unchanged here.
  - It works because the live area is `flex-1` in a column of fixed height. A menu above it shrinks its height, so the ResizeObserver fires as it does for More today (`LiveBrowser.svelte:347`).
  - The one state that could still overlap: the frame between the menu appearing and the next `dock`. The panel's menus live in SidePanel, not in LiveBrowser. Fix: the store bumps a `chromeRev` counter when a menu opens or closes, and LiveBrowser calls `place(true)` on it after `tick()`. The e2e asserts the page's bounds never intersect the menu's box.
  - Menus are capped at 240 px tall and scroll, so a short panel keeps some page.
- **Overflow and narrow widths:** tabs are 72-160 px, then the strip scrolls with the active tab in view, and +, maximize, close and the views button stay pinned. Below 1024 px the tabs collapse into a count button ("4 tabs") that opens a floating list, as the top bar does today. Every target is 44 px under 1024.
- New tabs, including agent-opened browser tabs, go at the end.

## 3. Per chat and restore
- The per-chat record grows from `{open, tab, file, page, scroll}` to `{open, active, tabs: [{kind, id?, path?, page?, scroll?}]}`. Board, file and view tabs live here.
- Browser tabs stay owned by the desktop (chat-tabs.js is the source of truth for which exist). The record keeps only their place in the order: `{kind: 'browser'}` placeholders. Tab ids are not kept across a restart, so after one, the k-th placeholder is matched to the k-th tab in the desktop's saved list. Extra desktop tabs go at the end; placeholders left with no tab are dropped.
- `doc` tabs are memory-only, as today (forgotten on restart).
- **Migration** (read once, written back in the new shape; damaged records start clean as today):
  - `tab: 'browser'` becomes active = the first browser tab.
  - `file` becomes a file tab with its page/scroll.
  - files/tasks/context/logs become that view's tab.
  - A record that was clean stays clean (no tabs, the empty state).
- Closing a tab never deletes anything: closing the board tab keeps `board.excalidraw`, and closing a file tab keeps the file.

## 4. The agent's tools
- `browser_tabs` lists browser tabs only, with unchanged names (`app-N`). `browser_show` is unchanged.
- An agent tab of a chat not on screen is parked, as today. It joins that chat's strip when the chat is shown.
- Board tools work on the chat's board whether or not its tab is open. Nothing else the model sees changes.

## 5. Native page placement
- Only a browser tab shows a native view. Leaving a browser tab for any other kind unmounts LiveBrowser and undocks, which parks the page as it does today when you leave the Browser tab. Browser-to-browser uses `showTab`, as today.
- `live-area`, `place()`, the heartbeat, the divider freeze and the `dock` chat check do not change.
- The live chrome loses row 1 (28 px): about 37 px at 1024 and up, and 53 px below. `browser-top-bar.mjs`'s height budget changes on purpose. The panel row above the chrome keeps a fixed height, so the page never jumps when a tab opens.

## 6. Risks, traps and tests
- **Traps:**
  - A menu opening without an immediate `place(true)` (section 2).
  - A late `tabs` answer from the chat just left adding its tabs to the new chat's strip: check the chat key.
  - Two writers of browser order: the page only orders and never creates or closes without the desktop's answer.
  - SidePanel.svelte and the store near 300 lines: split into `PanelTabsRow`, `PanelViewsMenu`, `PanelNewMenu`, and a pure `UI/stores/panel-tabs.ts`.
- **Unit:** `panel-tabs.ts` (open, select, close, single-instance views, empty state, placeholder matching after restart, every migration case, damaged input).
- **ONE real-Electron e2e**, `desktop/test/panel-tabs.mjs`, at 1440/1024/768/390 (390 has no panel; a stated skip with a no-overflow check). It asserts STATE:
  - from +: a browser tab, a file and a board (or a stub kind until the board exists);
  - from the views button: Context;
  - with a browser tab active, each menu open: the native bounds never intersect the menu's box, and Hidden browser is in the three-dots menu;
  - switching: which view is a child of the window, and the bounds equal `live-area` × zoom within 1.5 px;
  - closing down to the empty state;
  - another chat is clean, and coming back restores the strip;
  - after a relaunch the strip comes back;
  - no horizontal overflow, and 44 px targets at 768.
- **Specs to keep green or update on purpose:**
  - `per-chat-panel.mjs`, `per-chat-panel-desktop.mjs`, `runs-tab.mjs`, `sidepanel.mjs` and `context-panel.mjs` (tab test ids change);
  - `browser-top-bar.mjs` (row 1 moves, height budget);
  - `livebrowser.mjs`, `ask-panel-area.mjs` and the `ask-*` panel specs;
  - unchanged: `browser-bounds.mjs`, `browser-bounds-sequences.mjs` and `browser-divider-freeze.mjs`.

## 7. Risk, slices, order
- **Risk:** MEDIUM. It touches native placement and per-chat records, but no auth or permissions. Opus looks at the bounds e2e and the migration.
- **Slice 1 (one Sonnet builder):** the tab model, the strip, both menus, the empty state, view, browser, file and doc kinds, the migration, the chrome change, docs (`docs/UI-CHANGES.md`, `docs/ASK.md` where it says "Files tab") and the e2e. This is the bigger half, about 2-3 builder days of work, and the estimate is uncertain.
- **Slice 2:** the `board` kind, built as part of whiteboard slice 1, not as a separate builder.
- **Order:** merge this plan and slice 1 BEFORE the whiteboard builders start, so the Board is born as a strip kind and not as a fifth fixed tab. chat-whiteboard.md (PR #821) gets one line: "The Board tab is the `board` kind of docs/plans/panel-tabs.md."
