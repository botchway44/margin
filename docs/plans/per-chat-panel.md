# Per-chat side panel (C-386)

Owner: "opened files and tabs are not preserved per chat"; "even if i go to a new chat that doesnt have any browser and do some things and come back to the old one that had it should be able to restore as well". Rule: an open chat owns everything done in it (browser, panel, downloads, asks). A NEW chat starts clean.

## Today
- `stores/side-panel.svelte.ts` holds ONE app-wide state (`isOpen`, `tab` under `Margin.sidePanelTab`, `file`, `doc`, `wantPage`). `isOpen` is saved but never read (panel always closed at start).
- `desktop/browser/controller.js` has ONE `tabs` Map and ONE `active` tab; every chat sees every tab.

## What is per chat
- **Per chat:** panel open/closed; the tabs and the active one (since C-401; was active tab, open file or picture); the PDF page and text-file scroll (best effort); the browser tab set and active tab.
- **Global:** panel width, maximized, `covered`, divider drag state, the cookie jar (one sign-in for all chats), the 12-tab limit per chat.

A chat with no record is clean: panel closed, no tabs. (The record was `{open, tab, file, page, scroll}`; C-401 made it a tab list, [panel-tabs](panel-tabs.md) section 3, converted once on read.)

## Where it lives
1. **Panel state (page side):** `side-panel.svelte.ts` keeps `byChat: Map<chatKey, PanelState>` and saves ONE `appStorage` key, `Margin.panelByChat` (JSON, at most 200 chats, least recently opened dropped). `showingChat(key)` saves the leaving chat and loads the arriving one (or the clean default). The draft key (`NEW_CHAT_DRAFT_KEY`) is renamed in `draftBecame(id)`. Pictures (`doc`) are per chat in memory only.
2. **Browser tabs (desktop side):** the main process owns the views, so it owns the record. Each tab gets `owner` (a chat id or `draft`). Pure `desktop/browser/chat-tabs.js` keeps owner, `activeByChat`, last-shown times and the saved list, written (debounced) to `<dataDir>/browser-tabs.json` as `{ chat: { tabs: [{ url, title }], active } }`, http(s) only. `controller.js` (already over 1000 lines) only calls it.

## Switching chats (no native view is closed by a switch)
- `openChat` is the ONE place the tab set switches. The leaving chat's views are removed from the chat window and **parked on the stage window** (the never-shown window jobs use), muted. A view on no window takes no input, so a parked tab can still be driven by its chat's agent.
- `tabs`, `show-tab`, `go`, `nav`, `dock`, the toolbar and Ask/Pick routes see only the open chat's tabs. A new chat shows no tab; tabs opened there are owned by `draft` and handed over by `adoptDraft { id }` from `draftBecame`.
- A `dock` whose `chat` differs from `openChat` is ignored (late rectangle).

## Agent, job and download rules
- **Agent-opened tab:** owned by the calling chat; if not on screen it is parked at once and `onWantPanel()` is NOT called.
- **Agent scope:** an agent may only act on, list or close its own chat's tabs; another chat's id answers "Tab N is not open".
- **Scheduled-job tabs:** unchanged (hidden, on the stage, never saved, closed with the job).
- **Downloads:** `chatFor` is `driving ?? owner`, not "whatever chat is open".
- **Asks and pins** carry the tab owner's chat.
- **Deleted chat:** its tabs closed, both records dropped.

## Memory limits
Live views: the open chat's tabs plus parked ones, at most **16 across the app**. Above that the least recently shown parked tab is **suspended** (view closed, `{url, title}` kept). Never suspended: a tab an agent drives, a job tab, a tab with a download in flight. A suspended tab (and every tab after restart) loads only when shown; sign-ins survive, unsent form text does not.

## Migration
On first start `Margin.sidePanelTab` and `Margin.sidePanelOpen` are removed (never copied; no record means clean). `Margin.sidePanelWidth` stays. Tabs open at upgrade have no owner; the first `openChat` adopts them.

## Traps
1. Park on the stage window, not "no window" (a detached view stops taking input).
2. `act()` set `openChat` from ANY call carrying `chat`; only `openChat` may switch now.
3. A late `dock` from the chat just left would re-place the old tab (C-388 kind): check `chat`.
4. `addTab` calls `ensureWindow()` and `onWantPanel()` for every non-hidden tab: wrong for an agent tab off screen.
5. `MAX_TABS` is per chat; the live-view cap is separate.
6. A saved address may carry a token: `browser-tabs.json` is under the data dir, never logged, never sent to a model, cut to 2,000 characters per address.
7. `setRun`/`beforeRuns`: a run chat's default Runs tab must not leak into other chats.
8. `+layout.svelte` calls `showingChat` then `openChat`; the panel switch must come first.

## Done when
Unit (vitest) for switch/restore, clean new chat, draft rename, 200 cap, old keys removed; node tests for `chat-tabs.js` (owner, park vs suspend, cap and exceptions, file round trip, `chatFor`, cross-chat agent refused); ONE real-Electron e2e `desktop/test/per-chat-panel.mjs` at 1440/1024/768/390 asserting STATE (390 has no panel: no overflow, no native view): chat A opens a file and two tabs; a NEW chat is clean; back to A restores; an agent call from A while B is on screen opens a parked tab B never shows; a download in A lands in A; relaunch restores A and only the active tab loads.

## Slices (two builders, one after the other)
1. **Page side (MEDIUM):** per-chat panel state, persistence, migration, effect order, viewers' page/scroll. Built.
2. **Desktop side (HIGH):** `chat-tabs.js`, ownership/parking/suspend/restore, agent scope, `chatFor`, `adoptDraft`, `dock` check. Built.

**Risk:** overall MEDIUM. HIGH parts needing Opus review: the agent-scope check (one chat's agent must not reach another's signed-in tab), download attribution, parking and suspending, writing tab addresses to disk.

## Open questions for the owner (answered 2026-12-14)
1. After restart, a chat whose panel was open opens it again: yes.
2. Live-view cap 16, rest suspended: yes.
3. A picture opened from an attachment is forgotten on restart (file path kept): fine.
4. The "Agent browser" window shows only the open chat's tabs: yes (slice 2).

## Slice 1 status (built)
`stores/panel-by-chat.ts` (pure records, 200 cap, damaged text read as nothing); `side-panel.svelte.ts` per chat and restored on `showingChat(key)`; the new-chat page's record is in memory and moves in `draftBecame`; old keys removed; `forget` on delete; `+layout.svelte` runs `showingChat` before `setRun`; `FileViewer`/`PdfViewer` start at the saved page. Seams left for slice 2: `sidePanel.chatKey`, `sidePanel.forget(id)`, `draftBecame(id)`. A non-chat route (Settings, Home) uses the new-chat page's key.

## Slice 2 status (built)
`chat-tabs.js`, `chat-tabs-file.js` (atomic, 0600, defensive read), `stage.js`. `openChat` is the only call that changes the open chat; agent calls (`report` + chat) reach only their chat's tabs and `report` without a chat is refused; tabs not in front, and every tab of an off-screen chat, are parked muted; `adoptDraft`/`forgetChat` sent by the page; `dock` from another chat refused; `chatFor` = `driving ?? owner`.
Decisions: a suspended or not-yet-loaded tab is a record with no view, loaded when shown, picked or acted on by its chat's agent; a parked page keeps the stage's size (1280x800); tab ids are not kept across restart; a tab opened on the new-chat page stays there until its first message; job tabs are owned by no chat and not listed to an agent; closing the Agent browser window closes only the open chat's pages. Not done: asks and pins use the chat on screen (the same chat).
Opus review fixes (PR #813): view logic moved to `chat-views.js`; `reloaded` note; the limit holds a page for the whole load and call; saved paths with token-like segments kept by site only; `__proto__`-safe, `wx` temp, no write after dispose; `openChat`/`adoptDraft`/`forgetChat` refuse agent calls; stale undock ignored; incoming page hidden until its panel says where it is. An alert on a parked page is answered by the next call that acts on it.
Recheck fixes: a download goes to a chat only from its front tab or its agent's action (else the app folder); token-like paths saved as site only; a download pins its page 10 minutes at most; the toolbar closes only the open chat's tabs; address checks moved to `public-address.js`, so `controller.js` is smaller than main.
