# Browsers and computer control (the model's hands)

The hidden browser, the visible browser and computer control, and the safety rules for each.

Back to the [README](../README.md) or the [docs index](README.md).

## This is my own Mac (the browsers)

One switch, **Let the browsers open local addresses** (Settings > Tools > This is my own Mac, on by default in this build; the store keeps it in `Margin.config` and mirrors it to `<data>/local-access/state.json`, which the proxy and the desktop app re-read when it changes, so a flip works at once). Plan: [local-access](plans/local-access.md).

- **Local** means written as localhost or `*.localhost`, a loopback or RFC 1918 or `fc00::/7` address, or a `*.local` name whose every answer is one of those. It is decided by how the address is written, never by what a name resolves to: `evil.com` that answers `127.0.0.1` is refused (use localhost, an IP address or a `.local` name). `127.1`, `0x7f.1`, `0177.0.0.1`, `2130706433`, `[::1]`, `[::ffff:127.0.0.1]` and `localhost.` are read like a browser reads them.
- **Only an address the model or you OPEN counts** (`browser_open`, `browser_go`, the panel's address, the address bar). A page that was opened on a local address may call other local addresses (a dev app on `:3000` calling `:8000`, its links and redirects, its WebSocket for hot reload), decided from the page the tab is SHOWING now and from the frame that makes the request (a public iframe inside a local page gets nothing). WebRTC is removed from every agent browser page (a preload that deletes `RTCPeerConnection` and friends in every frame): a TURN server over TCP would reach a local port through the proxy. A public page never reaches a local address: not by `fetch`, an image, a frame, a WebSocket, a link, a pop-up, a redirect, WebRTC, or a request with no tab (a service worker). A local open that never loads (a 204, a download, a failure) leaves the page the tab was showing exactly as it was, with no local reach. The signed-in cookie jar is one jar, so `localhost` cookies are shared across ports.
- **Always closed, whatever the switch says:** Margin's own ports on any local address (the app 8123, the store 8124, the trace viewer 6026, the proxy's own listener and the Google sign-in listener while it waits), cloud metadata and link-local (`169.254/16`, `fe80::/10`, `fd00:ec2::`), `100.64/10` (Tailscale, NetBird), `0.0.0.0` and `::`, the Mac's special ranges, multicast and reserved, and every scheme but http, https and `about:blank` (`file:`, `chrome:`, `devtools:`, `view-source:`, `javascript:`, `data:`, `blob:`).
- **Scheduled jobs get none of it**: a job's tab is refused with its own text (`scheduled runs never open local addresses`).
- **The hidden browser** ([picture](images/browser-02-local-access.svg)): the browser container sits on the internal network and sends every request to `browser-proxy`, a second proxy container on the internal network and the normal one, started with `--add-host margin-mac:host-gateway` and the mirror FOLDER mounted read-only. Loopback is translated to the host-gateway address (tested on OrbStack: a server bound to the Mac's `127.0.0.1` only IS reached; Docker Desktop's `host.docker.internal` behaves the same, Lima was not tested); LAN addresses go straight; Margin's own ports are refused there too (on OrbStack `0.250.250.254:8124` IS the store). Only a client that sends the secret (the Basic-auth password) reaches local addresses, and the secret never reaches a public page: the chat's MAIN context (where public pages live) and a scheduled run's context send none, and so does the sandbox machine (which sees the same internal network, and is asked for credentials: 407). ONLY a tab the model opens on a local address gets a browser context of its own that carries the secret (so a redirect, a Worker's WebSocket or a preconnect from a public page cannot use it: Playwright's `route` never sees those). A local tab never moves on to a public address (the request is refused, and a redirect that lands there closes the tab at once), and the guard refuses a local request made by a frame that is public or sits anywhere below a public frame (a public iframe inside a local page, and the about:blank, srcdoc and blob: frames it makes, get no fetch, image or form to a local address; a local page's own blank/srcdoc/blob children still do; only a Worker's WebSocket, which has no page behind it, can still get through). Where the secret lives: the two 0600 env files in the sandbox folder and the two containers' environment (`docker inspect` shows it to anyone who can run docker); never a command line, a label or a mount. The secret is made once and kept in files only the store reads (`<sandbox>/browser-proxy-secret`, `browser.env`, 0600) and passed with `--env-file`, never `-e`. Inside, `browser/local_guard.py` judges every request of a chat context (a public page never reaches local; a page opened on a local address may; a page's own WebSocket to a non-public address is closed in the hidden browser, in a local tab too (measured), so a dev server's hot-reload socket does not work there (it does in the visible one); a Worker's WebSocket cannot be tied to a page at all, so from a local tab it still reaches local addresses; service workers are blocked in these contexts); a scheduled run's context refuses everything that is not public. A container made before this change is made again once (its tabs go).
- **llama-server and the proxy** pick the switches up from the same mirror (the shell's side is in [SECURITY.md](SECURITY.md#this-is-my-own-mac)).
- A refusal tells the model where the person can change it: `blocked: <url> is a local address, and local addresses are off. The person can turn them on in Settings > Tools > This is my own Mac.` Margin's own port: `... is one of Margin's own ports: it never opens, whatever the settings say.`
- Code: `desktop/browser/local-access.js` (the page-by-page rule), `store/src/chatstore/egress_local.py` and `egress_proxy.py` (the second line), `desktop/local-ports.js` (the ports the app listens on).

## The three tools

The model can use three things. Each one starts only when needed, and each one is controlled from outside the chat page.

| | Where it runs | What it is for | Code |
|---|---|---|---|
| **Hidden browser** (`browser_*`, `where="background"`) | Chromium in a container next to the sandbox. It uses the same internal network. Its egress goes through its OWN proxy container (`<name>-browser-proxy`), which refuses private addresses unless "Let the browsers open local addresses" is on (the sandbox machine keeps the strict shared proxy). | Reading pages, scraping, forms, anything nobody needs to watch. | `browser/headless_daemon.py`, `store/src/chatstore/browser.py`, `POST /api/browser/run` |
| **Visible browser** (`browser_*`, `where="app"`) | A native macOS window of the desktop app. It has the system title bar, a frosted background, tabs, an address bar, a ⌘T/⌘W/⌘L/⌘[ menu, a right-click menu and swipe to go back. The Dock icon bounces and you get a notification when it needs you. | Things you should see or join, such as logging in or a CAPTCHA. **Take over** hands the window to you. | `desktop/browser/` |
| **Computer control** (`computer_*`, off by default) | A small Swift helper app, `Margin Computer`. It holds the macOS Accessibility and Screen Recording permissions. | Opening and using Word, Notes, Finder and similar apps. | `desktop/computer/` |

## The picture: two browsers, one way out

[![The hidden and the visible browser, and the egress proxy](images/browser-01-hidden-and-visible.png)](images/browser-01-hidden-and-visible.svg)

Look at the two lanes and the single box under them. Both browsers reach the web only through an egress proxy, so both refuse private addresses unless you turn on **Let the browsers open local addresses** (Settings > Tools > This is my own Mac, [below](#this-is-my-own-mac-the-browsers)). The visible one has its own cookies and you can join in.

Where in the code: `ui/apps/chat/src/lib/utils/browser-tool.ts` (`where`), `store/src/chatstore/browser.py`, `browser/headless_daemon.py`, `desktop/browser/controller.js` (own cookie jar, tab and time limits, its own copy of the proxy), `store/src/chatstore/egress_proxy.py`.

## How the two browsers work

- They share the tools `browser_open/snapshot/screenshot/click/type/select/press/scroll/back/forward/reload/go/wait/find/hover/eval/tabs/close`. Two more are for the app browser only: `browser_show` (bring a tab to the front of the side panel) and `browser_upload` (attach a file of the chat's work folder to a file box).
- A tab is named like `bg-1` or `app-2`.
- A snapshot lists everything clickable with a number. The model works from numbers, not from guessed pixels.
- Pages are text from strangers. Every result is marked as data, never as instructions.
- The hidden browser is the default and is signed out. When a page there is a login wall (HTTP 401/403, a redirect to a sign-in page, a robot check, or a sign-in form and little else), the result starts with an app-written line, before the page's fenced text: "This page needs a login ... Tell the person, or if they want you to use their browser, open it with where="app"." A scheduled job gets the job version (do not type a password; call `hand_over`). The browser sends only one fixed word for it (`browser/login_wall.js`, `browser/wall_probe.py`), never a word of the page, so a page cannot write the line. A sign-in box in a page's header does not count. The tool text tells the model to use `where="app"` only when the person asks to see or use their browser, or when a login, CAPTCHA or payment needs it and they agreed.

### When your browser is not there (C-418, slice 2)

A `browser_open` with `where="app"` never fails just because the visible browser is missing: the hidden browser does the open, and the first line of the result (written by the app, outside any fence) says so: "Your browser is not available here (<why>); I used the background browser, which is signed out. The tab is bg-N: browser_show and downloads do not work on it." The login-wall hint of the hidden browser comes right after it.

- **Not there** means: no desktop bridge (a phone or a plain web page), the controller is not running, the person has taken over the browser, the 12-tab limit of the chat is reached, or the signed-in browser is Blocked. A narrow desktop window is not "not there": it opens in its own window.
- **Never** a fallback for a refused address, a redirect to another site, a time-out or any page error: those are real answers. And never the other way: nothing moves a call from the hidden browser to the visible one.
- **No card for a browser that will not be used:** with no desktop bridge, or with the signed-in browser Blocked, the open is decided before any signed-in card, so the person is never asked about it and nothing signed-in is saved from a device that has none. A taken-over browser or a full tab limit cannot be known in advance: the card stays there, and then the desktop answers `unavailable` (a code on the error, never matched by words; the person is not asked to hand back a browser the chat stopped waiting for).
- Only the page open falls back. A snapshot or click on `app-N` keeps its own rules (Blocked still refuses it with "Do not try again").
- `executeBrowserTool` takes an optional last `fallbackWhy`, which is how the card's "Use the background browser" answer (slice 3, below) hands in the same fallback. Every result after the switch carries `fallback: true` (also an error from the background browser: it is never reported as the person's browser refusing), and the signed-in approval line ("[Signed-in browser, always allowed ...]") is not put on it.

### Use your signed-in browser? (C-418, slice 3)

Under **Always allow** for "Acting as you" (without the everything switch), a `browser_open` with `where="app"` would open the person's own signed-in browser from any turn, silently. It now asks first, with ONE question and three answers: **Allow once**, **Allow for this chat**, **Use the background browser** (the open runs hidden, with slice 2's note "the person chose the background browser"; it is not a rejection, so the rest of the task may still use the visible browser).

- **Shown only for that case.** Under Needs approval the existing signed-in card already asks, so nobody is asked twice. Under Blocked the open falls back with no card. Every other `app-N` call keeps its own ask. With no desktop bridge there is no signed-in browser to ask about: no card, the open falls back.
- **Skipped only when the person already said it:** the "Always allow everything in my signed-in browser" switch is on; or what they TYPED in their latest message names their browser ("my browser", "my own / signed-in / visible browser", "the visible / app / signed-in browser", "the browser I'm logged in", "where I'm logged in", "Margin's browser", whole words, any case; "a browser" or "the browser" alone do not count). Only the message's own typed text is read (the stored `content`): never an attached file, PDF text, an MCP resource, a side-panel selection, a voice transcript or a tool result, because a page can put words in any of those. A message with any negation ("not", "no", "never", "n't", "without", "avoid", "instead of", "rather than", "stop") always asks, so "don't use my browser" is never consent.
- **A tab being open is NOT a reason to skip.** An earlier version skipped the card when the chat had a tab in the visible browser. It was removed: an agent's own `open` (a job, an earlier turn), or a tab restored from the last session, made Allow once permanent and outlived every way the grant should end. A chat with tabs is asked like any other, so the card can show once more than strictly needed, never fewer times than the person agreed to.
- **"Allow for this chat"** is in memory only, kept per chat id of the CALLING chat (`stores/signed-in-first-use.svelte.ts`). It ends on a switch to another chat, a new chat, a delete, a reload, a change of the "Acting as you" level (the line above the message box then goes away by itself), or **Ask again** on the line above the message box (`SignedInUseLine.svelte`). Blocked is decided first and wins. It never writes a setting.
- **Not forgeable:** the card is a different component (`SignedInUseCard.svelte`) made only for a card the gate (`services/browser-choice-gate.ts`) marked `firstUse`; the grant starts only from a click on that card, only for the chat on screen (a chat in the background counts it as Allow once), and the card's text is the app's own (only the site's host name comes from the call, cut to 120 characters and wrapped). The run log names what happened: the background browser is `tool.signed_in_background` (not a rejection), and "this chat" from a chat that is not on screen is logged as once, because that is how it ran.
- Code: `utils/browser-choice.ts` (the show and skip rules, pure), `services/browser-choice-gate.ts`, `stores/signed-in-first-use.svelte.ts`. Test: `desktop/test/browser-card.mjs`.

## What the model can do in the app browser (C-389)

Plan: [browser-full-control](plans/browser-full-control.md). Every call below is a tab action in `TAB_ACTIONS` (`desktop/browser/controller.js`), so it runs only after the person-has-taken-over check and the approved-site check (`desktop/browser/host-guard.js`). The side panel's own `go`, `nav` and `show-tab` actions are not reachable by the model: they run before those checks.

| Tool | Level | What it does |
|---|---|---|
| `browser_show` | reading | puts an `app-N` tab in front in the side panel (never a `bg-N` tab, never a scheduled job's hidden tab) |
| `browser_go` | opening | loads an address in a tab you have; judged like opening that address, and a redirect to another site closes the tab, as `browser_open` does. A page that asks "Leave this page?" (unsaved work) is always answered stay: the address does not change, the tab is not closed, and the answer says so (a dialog `accept` never applies to that question, for any call) |
| `browser_forward`, `browser_reload`, `browser_hover` | acting | forward, reload, move the pointer onto an element. Hover works on the tab in front only, and is believed only when the page says the element is under the pointer afterwards (`:hover`); a hidden page or a covered element gets an honest error, never "the pointer is over it" |
| `browser_click` | acting | also `double`, `button="right"` (the page's own menu; the system menu is kept down) and a point `x`,`y` on a screenshot |
| `browser_press` | acting | a key or a combination, by an allow-list: Shift with any key (not Delete), Control or Meta with A, Z, Y, Shift+Z, the arrows, Home, End, Backspace, Delete, Enter, Alt with the arrows. Anything else is refused (copy, paste, quit, close, new tab, and Cmd+Shift+T, which is the app's own Take over): `parseKey` in `desktop/browser/control.js` and `refused_key` in `headless_daemon.py`, both tested against `desktop/test/key-combos.json` |
| `browser_scroll` | acting | by `amount`, `to` top or bottom, or to an element; the answer gives the new position |
| `browser_wait` | reading | for the load, some text or an element, at most 15 seconds, and it stops at once if the person takes over |
| `browser_find` | reading | words on the page (past the first 80 elements of a snapshot): matches come back as numbered refs and the first is scrolled into view. The reply is page text, so it is fenced as untrusted |
| `browser_upload` | its own level | see below |

- **Dialogs** (`desktop/browser/dialog-guard.js`). Every tab action except `close` runs under the dialog guard. A dialog answered through the debugger unblocks the page but leaves Electron's NATIVE alert sheet on the person's screen until they click OK (measured by counting the app's windows: it never closes, not even with the tab), so while the guard is armed a small shim in the page (every frame of the page's own process, under a random per-guard property name) answers `alert`, `confirm` and `prompt` itself: dismissed by default (undefined, false, null), accepted when the call says `dialog="accept"` (true, the default text). The shim keeps what they said (at most 10 per answer, then a count), and the answer tells the model, fenced as page text. It is armed only while a call runs and for 15 seconds after it (it expires by its own clock, and the page's own functions come back), is disarmed at once on Take over, tab close, a move to another site and dispose, and a page that alerts in a loop gets its own `alert` THROWN after 100 answers so the loop ends. "Leave this page?" cannot be answered in the page: it goes through the debugger (never accepted, and its native sheet can stay: a known limit), and `browser_go` takes no `dialog`. The debugger is held only while the guard lives, so the person's own dialogs are never touched; a dialog the page opens later than the linger is the person's. The guard looks into at most 20 frames of the page's own process; a page with more has the rest armed only until their clock expires (they are neither read nor disarmed earlier). The background browser answers its dialogs with `page.on("dialog")`.
- **Pop-ups.** A link that wants a new window still opens a tab behind the one in front (never while paused, never from a hidden tab, at most one a second). The answer to the call that caused it names the tab, for example `app-7`, with its address and title only when it is on the approved site; a pop-up on another site is named and nothing more. While the person is picking sections of the page (Ask > Pick sections) the model's click, hover and key press wait.
- **Upload.** The chat store decides which file may leave (`store/src/chatstore/browser_upload.py`, `POST /api/chats/<chat>/browser-upload`): a plain file inside the chat's work folder, never through a link, never hidden, `cache` or `browser-downloads`, never the chat's own record, at most 25 MB. That fence is always on. The desktop checks the file is still the same one (path, inode, size, one name) on the file opened without following links, then hands the page a private read-only copy of it (`privateCopy`, in a folder only the app uses, swept after ten minutes and when the browser is disposed), so swapping the original for a link between the check and the attach cannot reach the page. It is attached through the debugger (`DOM.setFileInputFiles`); the page's own file picker never opens. The store's name checks ignore case. The background browser cannot see the work folder, so an upload is for an `app-N` tab only.
- **Scheduled jobs** keep their older tool set: the new tools are chat-only (jobs cannot ask the person).

## The agent's pointer (C-387)

Plan: [agent-cursor](plans/agent-cursor.md). The model picks a numbered element, so nothing on screen used to say where it acted. Now a small arrow glides to the element before a click, hover, type or scroll, a ring ripples on a click, and the arrow stays 1.5 seconds after the last action and goes.

- **Where it is drawn.** In a native view of its own (`desktop/browser/cursor.js`, `cursor.html`), 56 by 56 px, laid last in the window the page is in, so it is above the page and blocks the person's own pointer nowhere else. It is in the side panel and in the browser's own window alike. It is never in the page: the page cannot see it, change it or find it, and the model's own screenshots (a capture of the page view alone) are the same with it on and off.
- **What it is given.** Finite numbers only (`cursor-path.js` clamps them), through `draw(...)`. The page has no preload, no IPC, no Node and no network, and a content-security policy of its own.
- **Time.** Only the glide is waited for: 90 to 180 ms, ease-out, and 0 ms when the system asks for reduced motion (it jumps). It runs before `click()` checks the site and sends the click, so the check and the click stay back to back. The ring is never waited for. A glide not finished by 180 ms is cut short (the pointer jumps), so no action is held up more than 180 ms plus one page lookup (the target is read again after the glide, with a 1 s limit: a page that does not answer, because it is busy or showing a dialog, is refused with nothing done); a view that is missing or failed lets the action go on without a pointer. After the glide the target is looked up again (`box`, no scrolling) and the click or move goes to where the element is NOW; one that is gone or moved by more than 12 px is refused with nothing done. Any event on the pointer view (the mouse passing over it too) takes it away at once; the page gets its focus back only on a press or context-menu click on it, a key while it has focus, or its own focus, so a passing mouse never pulls focus from the chat box.
- **Where it is never shown.** A scheduled job's hidden tab, a tab that is not the one in front, while the person has taken over, while a picture is frozen under Mark up or the page is hidden as stale, while Pick mode is on, when the window is hidden or minimized, and after a page moves under it or navigates.
- **The setting.** "Show the agent's pointer in the browser", on by default, in Settings > Tools only. The app keeps it in `browser-cursor.json` in its data folder (`cursor-pref.js`). The chat page writes it with `cursorSet`, which is a person's call: one carrying `report` (every agent call) is refused.
- **Tested.** `test/cursor-path.test.js`, `cursor.test.js`, `cursor-pref.test.js` and the real-app `test/agent-cursor.mjs` (1440, 1024, 768 in the side panel, 390 in the browser window).

## The divider picture (`freezeFrame`)

While the side panel's divider is dragged, the live page (a native view that swallows the mouse) steps aside. To keep the page looking as it was, the chat page asks the desktop app for `freezeFrame` ahead of time, while the pointer rests on the divider: a picture of the page on show (longer side at most 1600 px, JPEG, with the page's CSS size), shown in the panel body for the length of the drag and dropped on release. It is display only: it is never stored, never put in a chat and never sent to a model. It is a person-driven action, not a tab action: the real guarantee is that the fixed mapping from browser tools to actions has no `freezeFrame`; as a second line, a call carrying `report` (sent with agent calls that have a chat) is refused. It is also refused when no page is docked, when the page is hidden on purpose (an Ask picture, a stale rectangle) or when the person has taken the browser over, and it gives up after 1 second; in each case the page just steps aside as before.

## Ask on the visible browser

A browser tab of the side panel has an **arrow button** in its bar that opens the ask toolbar (a floating, movable native overlay above the page: Select picks sections and the comment box opens next to the block; Area/Pen/Shapes/Text freeze the page into a picture, **Add to chat** with nothing picked adds the page's words; the old Ask row and Ask menu are gone), the right-click item **Ask About Selected Words**, and Shift+Cmd+A while the page has focus. See [ASK](ASK.md) for what a person sees. The desktop side is `desktop/browser/ask.js`, with three one-line routes in `controller.js`:

- `askSelection` (action): the page script's `selection` action (the ask routes run the page script in an isolated world, `createAskScript` in `desktop/browser/ask.js`, so the page cannot change it or read its answers; 8 seconds without an answer gives nothing) returns only `getSelection().toString()` clipped to 4,000 characters, or the fixed line `[password field, value not read]` when the keyboard is in a password field (owner decision 2026-12-16: a page with a password box works like any other; `docs/SECURITY.md`). The address and title come from the tab (`wc.getURL()`, `wc.getTitle()`), never from the page. The result goes through `pageWordsOf` (`desktop/browser/pin-words.js`, the one checker for pins and asks: http(s) only, caps). A hidden tab is never asked.
- The right-click item uses the browser process's own copy (`params.selectionText`), after one read of the page script's `selection` (`readSelection`): the browser's copy is replaced by the fixed password line when the keyboard is in a password field.
- The Edit menu's **Ask About Selection** calls `agentBrowser.menu.askSelection()`: when the live view's `webContents.isFocused()` it runs `askSelection` and sends `ask:words` to the chat page (`{ ok: true, text, title, url }` or `{ ok: false, reason }`), otherwise it sends `ask:shortcut` (the chat page's own selection). `preload.js` has `onAskWords` for the chat page only. A page gets no preload and no bridge.
- **An area** and **This whole page** freeze the page into a picture (`markupCapture`: the whole-page capture is cut at 6,000 CSS px tall and wide and 36 million device pixels), hide the view in place with `setVisible(false)` (same size, never moved or reloaded) and show it again with `markupRelease`. `marksContext` asks the page for the words under a box (`context` in `browser/page_script.js`, `max` up to 4,000 characters; 600 when not given). A page with a password box answers `markupCapture`, `marksContext` and `askSelection` with nothing at all. These actions are for the person's own hands, so they answer even while the person has taken over the browser; the model has no tool for them.

- **Pick sections** (S4b): `pickStart`, `pickNext`, `pickCommit`, `pickDrop`, `pickMarks`, `pickStop` and `pickWhole` (actions, answered even while the person has the browser). `browser/pick_layer.js` runs in the same isolated world as the page script (`createPickScript`); `pickStart` probes for a password box first and fails closed, then adds `before-mouse-event` and `before-input-event` handlers that take the mouse and Escape from the page (the wheel and other keys stay the page's) and pass hover, real left clicks and Escape to the layer. `pickNext` waits (up to 20 s) for the layer's next event and returns it retyped: a pick gives its kind and a 160-character preview only, and the words reach the chat page only through `pickCommit`, which probes again and gives the tab's own address and title. A navigation, a password box, the layer asking to end, or `pickStop` ends the mode and removes the layer. `pickWhole` is "This whole page" as the page's visible words. Both a pick and `pickWhole` are checked against what is painted: the layer lists text runs with the boxes of their lines (`hide` first, so it is not in the picture), the controller's `capture` (`capturePage`, and the existing whole-page capture) gives bitmaps, and `browser/pixels.js` keeps only the runs whose boxes are not flat; unverifiable runs are dropped and the answer says `partial` (and `checkedHeight` for a page). Plan: [pick-on-live-page](plans/pick-on-live-page.md).

Tests: `desktop/test/ask-pick.test.js`, `pixels.test.js`, `pick-dom.mjs` (the page-side geometry in headless Chromium), `ask-pick-pixels.mjs` (every hiding trick against the real capture), `ask-pick.mjs` (the real app, hostile fixtures), `ask.test.js`, `ask-selection.test.js`, `ask-menu.test.js`, `pin-words.test.js`, `marks-context.test.js` and the end to end `desktop/test/ask-browser.mjs`.

## Safety

The visible browser:

- has its own cookie jar (never yours) and no permissions;
- allows at most 12 tabs for each chat, and at most 16 live pages across the app (the least recently shown parked page is closed and reloads from its address when shown or acted on);
- gives every tab to one chat: a chat's tabs come back when you return to it, a new chat starts with none, and a chat's agent can only see and use its own chat's tabs (the Agent browser window shows only the open chat's). Tab addresses (no query strings, no job tabs) are kept in `browser-tabs.json` so a chat's tabs come back after a restart; only the one in front loads at first;
- saves every download, with no prompt and no switch: into the folder `work/downloads/` of the chat that drove the tab, or else the chat that owns the tab when you start it from that chat's front tab (a tab behind it, a parked tab and a tab with no chat save to the app's own folder; never your real Downloads folder), under a cleaned name, never over another file, 100 MB a file, 500 MB and 200 files a chat, 2 GB of disk kept free, 3 at a time. A download is never opened or run by Margin: a program, installer, script, disk image or unknown file is saved, marked **not opened**, and carries the macOS quarantine flag like every download. The model is told what was saved, reads text files with `read_file` (an `.xlsx`, `.docx` or PDF gets a text copy next to it), and every read of a download is fenced as data from a stranger. A tab no chat drove saves into `~/.margin/browser-downloads/`, which the model cannot reach. The hidden browser still has no downloads. See [Browser downloads](plans/browser-downloads.md);
- has a 60 second limit per action (a stuck page is closed);
- sends every request through its own copy of the egress proxy (public sites only, unless the local switch below is on). The proxy connects to the address it checked, so DNS rebinding and tricks like `::ffff:7f00:1` get nowhere. Its WebRTC is limited to proxied traffic (`disable_non_proxied_udp`), because WebRTC's UDP would skip the proxy.

The store also refuses any request whose `Host` is not `127.0.0.1` or `localhost`.

Computer control:

- asks you before it uses an app for the first time;
- asks you before every piece of typing (it shows you the text);
- asks you before risky keys and buttons (send, delete, save, quit...);
- never touches Terminal, System Settings, Keychain or password managers;
- cannot type into password fields;
- steps back while you use the mouse or keyboard;
- shows a red border while it is in control;
- stops when you press **⌘⇧Esc**.

The rules are in `desktop/computer/policy.js`. They are applied in the main process, whatever the chat's own tool-approval setting says.

### The signed-in browser's one switch

The signed-in browser asks before it reads, acts or runs code, and those are three separate permissions (running code is never covered by an Always allow for reading or acting). **Always allow everything in my signed-in browser** (Browser sign-ins, or the first entry of the run-code card's menu) turns all three on at once: the assistant can then read and send anything you can on every site you are signed in to, in every chat, without asking. It is your choice and it is off until you turn it on. A level you set to Blocked still wins over it, and turning it off returns to the three levels. See [Security](SECURITY.md) and [UI changes](UI-CHANGES.md), "Signed-in browser".

## The picture: computer control, the order of checks

[![The checks every computer control action passes](images/browser-02-computer-control.png)](images/browser-02-computer-control.svg)

Read the dark boxes from the top. The first one that answers wins. Steps 4 and 5 are the ones you feel: a card asks you, or the model steps back while you use the mouse.

Where in the code: `desktop/computer/controller.js` (the seven steps are listed in its header comment), `desktop/computer/policy.js` (never list, what asks, the pace), `desktop/computer/helper/main.swift` (password fields).

## Set up computer control (once)

1. Turn on "Let the model control this Mac" in Settings.
2. Choose **Computer > Set Up Permissions…**.
3. In each of Accessibility and Screen Recording, press the plus button, press Cmd+Shift+G, type `~/.margin`, add `Margin.app` (the small helper in that folder, not the Margin app you open) and switch on `Margin`.
4. If the list still has an older entry from before the rename (the helper's first name, `Llama` + `Computer`), select it and press the minus button. The old `~/.margin` app is left in place; Margin never deletes it.

The helper is built by `desktop/computer/helper/build.sh` (it needs Xcode's `swiftc`). It is built into `~/.margin/Margin.app`. It is rebuilt only when its source changes, because a rebuild makes macOS ask for permission again.

## What is tested, and what is not

Tested:

- The hidden browser filled in and submitted a real public form in a real container.
- The visible browser did the same in the real Electron app.
- The real Qwen model did both, and described a screenshot (`desktop/test/browser-model.mjs`, 9/9).
- Computer control's decisions, socket security and refusals (`desktop/test/computer*.{mjs,js}`).

**Not tested:** clicking, typing and screenshots of real apps. These need macOS permissions that only you can grant, so they have not been run.

Word is driven through its on-screen controls, like any app. There is no Word-specific scripting yet.
