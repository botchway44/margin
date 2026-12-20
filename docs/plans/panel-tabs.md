# The side panel as one tab strip (slice 1 built: C-401, PR #824; the Board kind arrives with the whiteboard)

Owner, 2026-12-15: "where the browser tab is, you can let it open a board, or a file or etc.." and "like this at the top here. If we open a new tab it goes there, new board continues, so when you press plus it asks, under a dropdown menu, whether it is a board, tab, etc." Then, circling the last button of the top row: "the files context etc.. will sit inside this button I have given you". Paths: `UI/` = `ui/apps/chat/src/lib/`.

## Decisions (owner, 2026-12-15)
1. **Views:** a view chosen from the views button opens as a closable tab in the strip.
2. **The views button** holds the system views (Files, Tasks, Context, Logs, Runs). Press opens the menu, picking opens that view as a tab, pressing again or Esc closes it. The strip shows by default only what the person works with: browser pages, boards, opened files.
3. **The + menu** is a simple dropdown: rows of icon, label and right-aligned shortcut, thin separator above the last row. Lists only what exists: Browser tab, Board, File.... No sub-menus or pickers.
4. **Hidden browser** lives in the browser's three-dots menu, not the views menu.
5. **All the panel's dropdowns FLOAT over the page and push nothing** (owner, on the first build: "why is a dropdown menu pulling the content down, doesn't make sense"). Covers +, views button, narrow tab list, browser three-dots menu. The native page covers anything the chat page draws, so while a menu is open over a browser tab the page shows as a STILL picture (`freezeFrame`, `utils/menu-still.ts`) and the menu is page content above it (section 2). Replaces the first plan's in-flow menus.
6. Agent-opened browser tabs go at the end. Drag to reorder and a recent-files list in + are later lines.

## Today (`main`, 81612695)
- Panel header (`SidePanel.svelte`) has fixed tabs Files, Browser, Tasks, Context, Logs, plus Runs on a run's chat; "Hidden browser" (Browser only), maximize, close; Option+Cmd+1-6.
- The Browser tab has its own bar (`LiveBrowser.svelte`): row 1 page tabs and + (`BrowserTabsRow.svelte`), row 2 address row (`BrowserBar.svelte`); below 1024 px one 44 px row with a tab-count button.
- Per chat (`panel-by-chat.ts`, `Margin.panelByChat`): open, tab, file, PDF page, scroll. Attachment pictures/PDFs are memory-only. Browser tabs are owned by the desktop (`chat-tabs.js`, `chat-views.js`, `browser-tabs.json`).
- `Margin.sidePanelTab` is already gone (since #791); the migration reads the per-chat record.

## 1. The model
- The top row is ONE strip: open tabs, **+**, then maximize, close and the **views button** (last).
- A tab is `{ kind, id }`. Kinds: `browser` (id = desktop tab id), `board` (one per chat, chat-whiteboard.md), `file` (path in the chat folder with page/scroll), `doc` (attachment picture or PDF, memory-only), and system views `files`, `tasks`, `context`, `logs`, `runs`.
- **Two menus:** **+** opens something NEW (Browser tab, Board, File...); the **views button** opens a system view (Files, Tasks, Context, Logs, Runs on a run's chat only).
- A view tab is single-instance (picking again selects it), closes with its x, shows icon plus name.
- The views button never toggles the panel (Cmd+J and close do); it exists only while the panel is open. With the panel closed, Option+Cmd+1-6 still open it onto that view; Option+Cmd+2 becomes "Browser" (last browser tab, or a new one).
- **Hidden browser** becomes a row in `BrowserMoreMenu.svelte`; today's header button goes, and BrowserPeek shows in the browser tab's place until the person goes back.
- **The browser's own row 1 goes away.** `BrowserTabsRow.svelte` becomes the generic `PanelTabsRow.svelte` (roving tabindex, Delete to close, active tab in view, + pinned). Row 2 (address row) shows only while the active tab is a browser page. Board and file tabs bring their own toolbar; views have none.
- **Empty state:** no tabs shows the + choices as rows and one line: "Files, Tasks and Context are under [views icon]". Never blank; closing the last tab leaves the panel open on this.

## 2. The menus
- **+ rows:** Browser tab (new `about:blank` tab, focus in address box; Option+Cmd+T); Board (opens or selects the chat's one board; Option+Cmd+B); separator; File... (opens or selects the Files view tab; picking a row opens that file as its own tab; Option+Cmd+1). Board is built (whiteboard slice 1, C-399); it is not listed on the new-chat page (no chat folder yet); no row is ever a stub.
- **Built as:** `BOARD_READY` in `stores/panel-tabs.ts` is true; views menu is Option+Cmd+0; the desktop `tabs` reply also says which chat the list is for (`chat`), so a list read while the chat was changing is never taken for the new chat's.
- **Shortcuts:** Shift+Cmd+B is taken by "Show Agent Browser" and Shift+Cmd+F by "Focus the message box", so both stay in the Option+Cmd family. Option+Cmd+T, B, 0 are free. Cmd+T stays the desktop menu's New Tab for the Agent browser window, unchanged.
- **Keyboard:** both menus `role="menu"` with roving focus as `BrowserMoreMenu`; Enter, Space or Down opens, arrows walk, Esc or the button again closes and returns focus. One menu open at a time.
- **Where they open:** an absolutely positioned dark popover under the strip; nothing moves. Over a BROWSER tab, `menu-still.ts` asks the desktop for a picture (`freezeFrame`, BEFORE the page steps aside), the page steps aside (`undock` with `keepPick`), and the picture shows under the menu. On close the page is placed again at the same rectangle, then the picture goes. A failed capture leaves the area blank with "The page is hidden while this menu is open." Esc, outside press, a choice, chat switch and panel close all close the menu. A frozen Ask picture is already a still. Other tabs have no native page; the popover just floats. The toolbar's own menus are the next part (`docs/plans/browser-top-bar.md` slice 2).
  - Works because the live area is `flex-1` in a fixed-height column (ResizeObserver, as for More today).
  - The one overlap state, between menu appearing and next `dock`: the store bumps a `chromeRev` counter on open/close and LiveBrowser calls `place(true)` after `tick()`. The e2e asserts page bounds never intersect the menu box.
  - Menus cap at 240 px tall and scroll.
- **Narrow:** tabs 72-160 px, then the strip scrolls with the active tab in view; +, maximize, close, views stay pinned. Below 1024 px tabs collapse into a count button ("4 tabs") opening a floating list. Targets 44 px under 1024.

## 3. Per chat and restore
- Record grows from `{open, tab, file, page, scroll}` to `{open, active, tabs: [{kind, id?, path?, page?, scroll?}]}`.
- Browser tabs stay owned by the desktop; the record keeps only order placeholders `{kind: 'browser'}`. After a restart the k-th placeholder matches the k-th tab in the desktop's saved list; extra desktop tabs go at the end; leftover placeholders are dropped.
- `doc` tabs are memory-only.
- **Migration** (read once, written back; damaged records start clean): `tab: 'browser'` becomes active = first browser tab; `file` becomes a file tab; files/tasks/context/logs become that view's tab; a clean record stays clean.
- Closing a tab never deletes anything (board keeps `board.excalidraw`, file stays).

## 4. The agent's tools
`browser_tabs` lists browser tabs only (names `app-N` unchanged); `browser_show` unchanged. An agent tab of a chat not on screen is parked and joins the strip when the chat shows. Board tools work whether or not the tab is open.

## 5. Native page placement
Only a browser tab shows a native view. Leaving it for another kind unmounts LiveBrowser and undocks (parks the page as today); browser-to-browser uses `showTab`. `live-area`, `place()`, heartbeat, divider freeze and the `dock` chat check do not change. The live chrome loses row 1 (28 px): about 37 px at 1024+ and 53 px below, so `browser-top-bar.mjs`'s height budget changes on purpose; the panel row above keeps a fixed height.

## 6. Risks, traps and tests
- **Traps:** a menu opening without immediate `place(true)`; a late `tabs` answer from the chat just left (check the chat key); two writers of browser order (the page only orders, never creates or closes without the desktop's answer); SidePanel and the store near 300 lines (split into `PanelTabsRow`, `PanelViewsMenu`, `PanelNewMenu`, pure `UI/stores/panel-tabs.ts`).
- **Unit:** `panel-tabs.ts` (open, select, close, single-instance views, empty state, placeholder matching, every migration case, damaged input).
- **ONE real-Electron e2e** `desktop/test/panel-tabs.mjs` at 1440/1024/768/390 (390 has no panel; stated skip with no-overflow check), asserting STATE: tabs from + and views; native bounds never intersect an open menu; Hidden browser in the three-dots menu; bounds equal `live-area` x zoom within 1.5 px; closing to empty; another chat clean and the strip restored on return and after relaunch; no overflow; 44 px at 768.
- **Specs to keep green or update on purpose:** `per-chat-panel*.mjs`, `runs-tab.mjs`, `sidepanel.mjs`, `context-panel.mjs` (test ids change), `browser-top-bar.mjs`, `livebrowser.mjs`, `ask-*`; unchanged: `browser-bounds*.mjs`, `browser-divider-freeze.mjs`.

## 7. Risk, slices, order
- **Risk:** MEDIUM (native placement and per-chat records, no auth). Opus looks at the bounds e2e and the migration.
- **Slice 1 (one Sonnet builder, built):** tab model, strip, both menus, empty state, view/browser/file/doc kinds, migration, chrome change, docs (`docs/UI-CHANGES.md`, `docs/ASK.md`) and the e2e. About 2-3 builder days, estimate uncertain.
- **Slice 2:** the `board` kind, built inside whiteboard slice 1.
- **Order:** merge this plan and slice 1 BEFORE the whiteboard builders start, so the Board is born as a strip kind. chat-whiteboard.md (PR #821) gets one line: "The Board tab is the `board` kind of docs/plans/panel-tabs.md."
