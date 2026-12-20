# Per-chat side panel (C-386)

Owner: "opened files and tabs are not preserved per chat"; "even if i go to a new chat that doesnt have any browser and do some things and come back to the old one that had it should be able to restore as well". Rule: an open chat owns everything done in it (browser, panel, downloads, asks). A NEW chat starts clean.

## Today
- `stores/side-panel.svelte.ts` holds ONE state for the whole app: `isOpen`, `tab` (saved under the single key `Margin.sidePanelTab`), `file`, `doc`, `wantPage`. `isOpen` is saved under `Margin.sidePanelOpen` but never read (the panel is always closed at start). `showingChat()` only drops a picture opened from another chat; nothing is put back.
- `desktop/browser/controller.js` has ONE `tabs` Map and ONE `active` tab. Every chat sees every tab. `openChat` is used only to decide which chat a person's download belongs to.

## What is per chat
| Per chat | Stays global |
|---|---|
| panel open or closed; the tabs (browser places, files, views) and the active one, as of C-401 (was: active panel tab, the open file or picture); the PDF page (and scroll top of a text file, best effort) | panel width, maximized, `covered`, divider drag state |
| the browser tab set and which tab is active | the cookie jar (one sign-in for all chats), the 12-tab limit per chat |

A chat with no record (a new chat, or one never opened since this change) is clean: panel closed, no tabs. (The record's shape was `{open, tab, file, page, scroll}` here; C-401 turned it into a tab list, [panel-tabs](panel-tabs.md) section 3, and converts the old shape once when read.)

## Where it lives
1. **Panel state (page side).** `side-panel.svelte.ts` keeps `byChat: Map<chatKey, PanelState>` in memory and saves it as ONE `appStorage` key, `Margin.panelByChat` (JSON, at most 200 chats, least recently opened dropped). `showingChat(key)` becomes the switch: save the leaving chat's state, load the arriving one (or the clean default). The draft key (`NEW_CHAT_DRAFT_KEY`) is renamed to the real id in `draftBecame(id)`, exactly like `doc` is today. A picture (`doc`, a data or object URL) is kept per chat in memory only, never written to disk.
2. **Browser tabs (desktop side).** The main process owns the views, so it owns the record. Each tab gets `owner` (a chat id, or `draft`). A new pure module `desktop/browser/chat-tabs.js` keeps `owner`, `activeByChat`, last-shown times and the saved list, and is written (debounced) to `<dataDir>/browser-tabs.json` as `{ chat: { tabs: [{ url, title }], active } }`, http(s) addresses only. `controller.js` only calls it (the file is already over 1000 lines: no new logic in it beyond the calls).

## Switching chats (no native view is ever closed by a switch)
- `openChat` becomes the ONE place the tab set switches: `active = activeByChat.get(chat)`, then `placeActive()`. The leaving chat's views are taken off the chat window with `removeChildView` and **parked on the stage window** (the never-shown window jobs already use), at the size they last had, muted (`setAudioMuted(true)`). A view on no window does not lay out or take input, so a parked tab can still be driven by its chat's agent.
- `tabs`, `show-tab`, `go`, `nav`, `dock`, the toolbar window and the Ask/Pick routes see only the open chat's tabs. A new chat's `openChat` (chat `null`) shows no tab; tabs the person opens there are owned by `draft` and handed to the real id by a new `adoptDraft { id }` action sent from `draftBecame`.
- A `dock` whose `chat` differs from the controller's `openChat` is ignored (it is a late rectangle from the chat just left).

## Agent, job and download rules
- **Agent-opened tab:** owned by the calling chat (`report` + `chat`), never by the chat on screen. If that chat is not on screen the tab is parked at once and `onWantPanel()` is NOT called (no panel pops open in another chat).
- **Agent scope:** an agent call may only act on, list or close tabs its own chat owns. Another chat's tab id answers "Tab N is not open" (same text as today, nothing leaks).
- **Scheduled-job tabs:** unchanged. Hidden, owned by the run's chat, on the stage, never shown, never saved to `browser-tabs.json`, closed with the job.
- **Downloads:** `chatFor` becomes `driving ?? owner` (the tab's owner), no longer "whatever chat is open". The person can only click a tab of the chat on screen, so the result is the same today and right after a switch.
- **Asks and pins** from the live page carry the tab owner's chat, not the chat on screen.
- **Deleted chat:** its tabs are closed and its records (both files) dropped.

## Memory limits
- Live views: the open chat's tabs plus parked tabs, at most **16 across the app**. Above that, the least recently shown parked tab is **suspended**: its view is closed, its `{ url, title }` kept. Never suspended: a tab an agent is driving, a job tab, a tab with a download in flight.
- A suspended tab (and every tab after an app restart) loads again only when it is shown: opening a chat loads its active tab; the others load when clicked. Sign-ins survive (shared cookie jar); unsent form text does not.

## Migration
On first start: `Margin.sidePanelTab` and `Margin.sidePanelOpen` are removed (never copied: a chat with no record starts clean). `Margin.sidePanelWidth` stays as is. Tabs open at upgrade time have no owner; the first `openChat` adopts them.

## Traps
1. Parking must use the stage window, not "no window": a detached view stops taking input and an agent in a hidden chat fails.
2. `act()` today sets `openChat` from ANY person call that carries `chat`; with per-chat tabs that would switch tab sets implicitly. Only `openChat` may switch.
3. A late `dock` from the chat just left would re-place the old tab over the new chat (the C-388 kind of bug): check `chat` on `dock`.
4. `addTab` calls `ensureWindow()` and `onWantPanel()` for every non-hidden tab: wrong for an agent tab of a chat not on screen.
5. `MAX_TABS` is counted per chat; the live-view cap is separate.
6. A saved address may carry a token in its query: `browser-tabs.json` lives under the data dir, is never logged, never sent to a model, and is cut to 2,000 characters per address.
7. `setRun`/`beforeRuns`: a run chat's default tab is Runs; its saved tab must not leak into other chats.
8. `+layout.svelte` calls `showingChat` and `openChat` from two effects; the panel switch must happen before the browser one so LiveBrowser never docks with the old chat id.

## Files
- `ui/apps/chat/src/lib/stores/side-panel.svelte.ts` (per-chat map, switch, migration), new `stores/panel-by-chat.ts` (pure save/load/cap) if it passes ~300 lines
- `ui/apps/chat/src/routes/+layout.svelte` (one effect: panel switch then `openChat`)
- `components/app/side-panel/SidePanel.svelte`, `FileViewer.svelte`, `PdfViewer.svelte` (read/write page and scroll through the store), `LiveBrowser.svelte` (send `chat` with `dock`; `adoptDraft`)
- `desktop/browser/chat-tabs.js` (new), `desktop/browser/controller.js`, `desktop/browser/downloads.js` (`chatFor`)
- Docs: `docs/BROWSER-AND-COMPUTER.md` (tabs per chat, limits, downloads rule), `docs/UI-CHANGES.md`

## Done when
- **Unit (vitest):** switch saves and restores; new chat clean; draft becomes the id; 200-chat cap; old keys removed; width untouched.
- **Unit (node test):** `chat-tabs.js` owner, active per chat, park vs suspend order, the 16 cap and its exceptions, the saved file round trip (http(s) only, no job tabs); `chatFor` uses the owner; an agent call of chat A on chat B's tab is refused.
- **One real-Electron e2e** `desktop/test/per-chat-panel.mjs`, local fake server only (the controller's `network` option), at 1440/1024/768/390, asserting STATE (the `tabs` answer, which views are children of the chat window, the store's per-chat record), never page text: chat A opens a file and two tabs; a NEW chat is clean (panel closed, zero tabs, no view on the window); a tab opened there stays there; back to A restores tab, file and active page; an agent call from A while B is on screen opens a parked tab that B never shows; a person download in A lands in A; quit and relaunch: A's panel and tab list come back and only the active tab loads. At 390 there is no side panel (as in `browser-panel-bounds.md`): assert no horizontal overflow and no native view on the window. Run green, numbers in the PR.

## Slices (two builders, one after the other)
1. **Page side (MEDIUM):** panel state per chat, persistence, migration, layout effect order, viewers' page/scroll, unit tests, the e2e's panel part.
2. **Desktop side (HIGH):** `chat-tabs.js`, controller ownership/parking/suspend/restore, agent scope, `chatFor`, `adoptDraft`, `dock` check, docs, the e2e's browser part. Needs slice 1 merged.

## Risk
Overall MEDIUM. HIGH parts, which need an Opus review: the agent-scope check (one chat's agent must not reach another chat's signed-in tab), the download attribution change, parking and suspending views (an agent acting on a parked or suspended tab), and writing tab addresses to disk.

## Open questions for the owner
1. After an app restart, should a chat whose panel was open open it again? (Today the panel is always closed at start, on purpose.) Proposed: yes.
2. Live-view cap of 16 across the app, the rest suspended and reloaded when shown: right number?
3. A picture opened from a chat attachment is forgotten on restart (only the file path survives): fine?
4. The separate "Agent browser" window shows only the open chat's tabs: fine?

## Slice 1 status (built)
Owner answers, 2026-12-14: yes (a chat whose panel was open opens it again after a restart); limit of 16 live pages; a picture opened from an attachment is forgotten on restart (its file path is kept); the Agent browser window shows only the open chat's tabs (slice 2).

**Slice 1 did (page side):** `stores/panel-by-chat.ts` (pure records: parse, save, 200-chat cap, damaged text read as nothing); `side-panel.svelte.ts` keeps open, tab, file, PDF page and text scroll per chat, saved as `Margin.panelByChat` and restored on `showingChat(key)`; pictures are per chat in memory only; the new-chat page's record is in memory only and moves to the new id in `draftBecame` (the first message always takes the panel along, not only a picture); the two old keys are removed at start; a deleted chat's record goes (`forget`); `+layout.svelte` runs `showingChat` before `setRun` (a run chat's Runs tab is never saved); `FileViewer` starts the PDF page and text scroll where the chat left them (`SidePanel` re-makes it per file); `PdfViewer` clamps a kept page past the end. Tests: `tests/unit/panel-by-chat.test.ts`, `tests/unit/side-panel-per-chat.test.ts`, `desktop/test/per-chat-panel.mjs` (page part).

**Slice 1 did NOT do (slice 2):** anything native: `chat-tabs.js`, tab ownership, parking, the 16-view cap, agent scope, `chatFor`, `adoptDraft`, the `dock` chat check, `browser-tabs.json`, the Agent browser window, and the e2e's browser part. The seams it leaves: `sidePanel.chatKey` (the chat the panel shows, set before the layout's `openChat` effect runs), `sidePanel.forget(id)` (called when a chat is deleted: slice 2 adds its tab record drop beside it), and `draftBecame(id)` (slice 2 sends `adoptDraft { id }` from the same place). A page on a non-chat route (Settings, Home) uses the new-chat page's key, as `askTarget` does today.

## Slice 2 status (built)
`desktop/browser/chat-tabs.js` (owner records, each chat's front tab, the 16-page limit, what is saved; pure, unit tested), `chat-tabs-file.js` (browser-tabs.json: atomic, 0600, defensive read), `stage.js` (the never-shown stage window, moved out of the controller). The controller: `openChat` is the only call that changes the open chat; a person's call reaches the open chat's tabs (and a job's, for the signed-in bridge); an agent call (`report` + chat) reaches only its own chat's tabs, and `report` without a chat is refused; tabs not in front, and every tab of a chat not on screen, are parked on the stage (muted); `adoptDraft` and `forgetChat` are sent by the page (`draftBecame`, `forget`); `dock` from another chat is refused; `chatFor` is `driving ?? owner`.
Decisions: a suspended or not-yet-loaded tab is a record in chat-tabs.js with no view, and is loaded again when shown, picked, or acted on by its own chat's agent (an address that may not be opened now is refused in words); a parked page keeps the stage's size (1280x800) rather than the size it last had; tab ids are not kept across a restart (the agent lists tabs first); a tab opened on the new-chat page stays on that page until its first message hands it to the new chat; a call with `report` and no chat is refused so it cannot be taken for the person's; scheduled-job tabs are owned by no chat and are not listed to an agent; closing the Agent browser window closes only the open chat's pages. Not done: asks and pins use the chat on screen (the tab shown is always the open chat's, so it is the same chat). Tests: `chat-tabs.test.js`, `browser-downloads.test.js`, `per-chat-panel-desktop.mjs`.

Review fixes (Opus, PR #813): the view logic moved out of the controller into `desktop/browser/chat-views.js` (park, show, switch, wake, the page limit, reach); `reloaded` note on a page loaded again; the limit holds a page for the whole load and the whole call; a go-to on a closed tab starts from an empty page; saved paths with token-like segments are kept by site only; `__proto__`-safe, `wx` temp, no write after dispose; `tabs` does not take download notes; a pop-up's owner is read when asked; `openChat`/`adoptDraft`/`forgetChat` refuse agent calls; an undock carries the chat its panel last placed a page for and a stale one is ignored; after a switch the incoming page stays hidden until its own panel says where it is. An alert on a parked page is answered by the call that next acts on it (the guard of #812 will answer it earlier).

Recheck fixes: a download goes to a chat only from that chat's front tab or its agent's action (else the app folder); token-like paths (short tokens, one-letter prefixes, share/confirm words, short-link sites, meeting codes) are saved as the site only; a call that already ended takes no hold; a download pins its page 10 minutes at most; the toolbar closes only the open chat's tabs; an agent sees its own hidden tabs; `adoptDraft`/`forgetChat`/`listOf` live in chat-views.js and the address checks moved to public-address.js, so controller.js is smaller than main.
