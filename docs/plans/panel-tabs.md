# The side panel as one tab strip (plan, nothing built)

Owner, 2026-12-15: "where the browser tab is, you can let it open a board, or a file or etc.." and "like this at the top here. If we open a new tab it goes there, new board continues, so when you press plus it asks, under a dropdown menu, whether it is a board, tab, etc." Then, circling the last button of the top row: "the files context etc.. will sit inside this button I have given you". Paths: `UI/` = `ui/apps/chat/src/lib/`.

## Today (`main`, 81612695)
- The panel header (`UI/components/app/side-panel/SidePanel.svelte:104-124`) has fixed tabs: Files, Browser, Tasks, Context, Logs, plus Runs on a run's chat. It also has "Hidden browser" (on Browser only), maximize and close. Option+Cmd+1-6 open them.
- The Browser tab has its own bar (`LiveBrowser.svelte:570`): row 1 holds the page tabs and a + (`browser/BrowserTabsRow.svelte`), row 2 is the address row (`browser/BrowserBar.svelte`). Below 1024 px they share one 44 px row with a tab-count button.
- Per chat (`UI/stores/panel-by-chat.ts`, `Margin.panelByChat`): open, tab, file, PDF page and scroll. A picture or PDF from an attachment is memory-only. Browser tabs are owned by the desktop (`desktop/browser/chat-tabs.js`, `chat-views.js`, `browser-tabs.json`).
- Note: `Margin.sidePanelTab` is already gone (removed at start since #791). The migration below is from the per-chat record, not from that key.

## 1. The model
- The panel's top row is ONE strip, left to right: the open tabs, a **+**, then maximize, close and the **views button** (the circled icon, last).
- A tab is `{ kind, id }`. Kinds: `browser` (a live page; the id is the desktop's tab id), `board` (one per chat, per chat-whiteboard.md), `file` (a path in the chat's folder, with its page/scroll), `doc` (an attachment picture or PDF, memory-only), and the built-in views `files`, `tasks`, `context`, `logs`, `runs`, `hidden-browser`.
- **Two menus, kept distinct:**
  - **+** opens something NEW: Browser tab, Board, File.
  - The **views button** switches to the panel's built-in views: Files, Tasks, Context, Logs, Runs (on a run's chat only), and Hidden browser.
- **A chosen view opens as a tab in the strip** (recommended). There is one model and one restore path, and the person sees what is open. Each view is single-instance: choosing it again just selects it. It closes with its x like any tab. Its tab is icon plus name, so it reads apart from pages.
- The views button only opens its menu. It does not toggle the panel: Cmd+J and close already do that, and an icon that does two things surprises people. The button sits in the panel's row, so it exists only while the panel is open. With the panel closed, Option+Cmd+1-6 still open the panel straight onto that view (they keep their keys, and Option+Cmd+2 becomes "Browser": the last browser tab, or a new one).
- **The browser's own row 1 goes away.** Its pages are browser tabs in the panel strip. `BrowserTabsRow.svelte` becomes the generic `PanelTabsRow.svelte` (it keeps the roving tabindex, Delete to close, active tab in view, + pinned). Row 2 (the address row, `BrowserBar`) shows only while the active tab is a browser page. Board and file tabs bring their own toolbar (the board's is Excalidraw's; a file keeps FileViewer's), and the views have none.
- **Empty state.** When a chat has no tabs (a first-time person, or the last tab was closed), the panel shows the + choices as three rows (Browser tab, Board, File) and one line: "Files, Tasks and Context are under [views icon]". The panel is never blank. Closing the last tab leaves the panel open on this state.

## 2. The menus
- **+ menu:** Browser tab (a new tab on `about:blank`, focus in the address box), Board (opens or selects the chat's one board), File... (opens the Files view, where picking a row opens that file as its own tab). A recent-files list inside the menu is a later line.
- **Keyboard:** both are `role="menu"`. Enter, Space or Down opens a menu; the arrows walk it; Esc closes it and returns focus to its button. New keys: Option+Cmd+T for the + menu and Option+Cmd+0 for the views menu. Neither is in `UI/constants/shortcut-registry.ts` today; confirm against the desktop menu in the PR.
- **Over a live page:** a native view covers DOM, so a menu opened while a browser tab is active would sit under the page. Recommended: freeze it the way the divider does. A still picture of the page shows (`DividerFreeze`, `freezeFrame`), the page steps aside while the menu is open, and comes back on close, so nothing blinks.
- **Overflow and narrow widths:** tabs are 72-160 px, then the strip scrolls with the active tab in view, and + and the views button stay pinned. Below 1024 px the tabs collapse into a count button ("4 tabs") that opens an in-flow list, as the top bar does today. Every target is 44 px under 1024.
- **Reordering** by drag is a later line. New tabs go at the end; agent-opened browser tabs go at the end too.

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
  - Menus under the native page (section 2).
  - A late `tabs` answer from the chat just left adding its tabs to the new chat's strip: check the chat key.
  - Two writers of browser order: the page only orders and never creates or closes without the desktop's answer.
  - SidePanel.svelte and the store near 300 lines: split into `PanelTabsRow`, `PanelViewsMenu`, `PanelNewMenu`, and a pure `UI/stores/panel-tabs.ts`.
- **Unit:** `panel-tabs.ts` (open, select, close, single-instance views, empty state, placeholder matching after restart, every migration case, damaged input).
- **ONE real-Electron e2e**, `desktop/test/panel-tabs.mjs`, at 1440/1024/768/390 (390 has no panel; a stated skip with a no-overflow check). It asserts STATE:
  - from +: a browser tab, a file and a board (or a stub kind until the board exists);
  - from the views button: Context;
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
