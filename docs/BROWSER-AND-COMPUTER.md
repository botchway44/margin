# Browsers and computer control (the model's hands)

The hidden browser, the visible browser and computer control, and the safety rules for each. Every security rule is in [SECURITY.md](SECURITY.md); this page keeps the short form.

Back to the [README](../README.md) or the [docs index](README.md).

## This is my own Mac (the browsers)

One switch, **Let the browsers open local addresses** (Settings > Tools > This is my own Mac, off by default). The store keeps it in `Margin.config` and mirrors it to `<data>/local-access/state.json`, which the proxy and desktop app re-read on change, so a flip works at once. Plan: local-access. Full rules: [SECURITY.md](SECURITY.md#this-is-my-own-mac).

- **Local** means localhost or `*.localhost`, a loopback, RFC 1918 or `fc00::/7` address, or a `*.local` name whose every answer is one of those. It is decided by how the address is written, never by what a name resolves to: `evil.com` answering `127.0.0.1` is refused. Odd spellings (`127.1`, `0x7f.1`, `2130706433`, `[::1]`, `localhost.`) are read as a browser reads them.
- **Only an address the model or you OPEN counts** (`browser_open`, `browser_go`, the panel's address, the address bar). A page opened on a local address may call other local addresses (a dev app on `:3000` calling `:8000`, its links, redirects and hot-reload WebSocket), decided from the page the tab is SHOWING now and the frame making the request (a public iframe inside a local page gets nothing). A public page never reaches a local address by any route. WebRTC is removed from every agent browser page (a TURN server over TCP would reach a local port through the proxy). The signed-in cookie jar is one jar, so `localhost` cookies are shared across ports.
- **The model's plain web fetch tool follows this switch too, but its own rules** (C-496): with it on, `fetch` may read local addresses on any port. Margin's own ports are reachable by fetch (not by the browsers), see [SECURITY](SECURITY.md#this-is-my-own-mac). The list below stays true for the BROWSERS only.
- **Always closed for the browsers, whatever the switch says:** Margin's own ports on any local address (app 8123, store 8124, trace viewer 6026, the proxy's and Google sign-in listeners), cloud metadata and link-local (`169.254/16`, `fe80::/10`, `fd00:ec2::`), `100.64/10` (Tailscale, NetBird), `0.0.0.0` and `::`, the Mac's special ranges, multicast and reserved, and every scheme but http, https and `about:blank`.
- **Scheduled jobs get none of it.**
- **The hidden browser** ([picture](images/browser-02-local-access.svg)) sends every request to `browser-proxy`, a second proxy container (`--add-host margin-mac:host-gateway`, the mirror folder mounted read-only). Loopback is translated to the host-gateway address (tested on OrbStack, where a server bound only to the Mac's `127.0.0.1` IS reached; Docker Desktop behaves the same; Lima not tested). Margin's own ports are refused there too (on OrbStack `0.250.250.254:8124` IS the store). Only a client that sends the secret (Basic-auth password) reaches local addresses: ONLY a tab the model opens on a local address gets its own browser context carrying it, so the main context, a scheduled run's context and the sandbox send none. A local tab never moves on to a public address (a redirect that lands there closes the tab), never loads a public frame unless you turn on "Let third-party frames load in local pages" (off by default), and no public code runs in the context holding the secret (ads and widgets inside a local dev app do not appear in the hidden browser; public images, scripts, CSS and fonts still load). The secret lives in 0600 files only the store reads (`<sandbox>/browser-proxy-secret`, `browser.env`) passed with `--env-file`, and in the two containers' environment (`docker inspect` shows it to anyone who can run docker); never a command line, label or mount. A page's own WebSocket to a non-public address is closed in the hidden browser, so a dev server's hot-reload socket does not work there (it does in the visible one). A Worker's WebSocket cannot be tied to a page, so from a local tab it still reaches local addresses. Service workers are blocked. A container made before this change is made again once (its tabs go). Code: `browser/local_guard.py`.
- A refusal tells the model where the person can change it (`blocked: <url> is a local address, and local addresses are off. The person can turn them on in Settings > Tools > This is my own Mac.`); Margin's own port: `... is one of Margin's own ports: it never opens, whatever the settings say.`
- Code: `desktop/browser/local-access.js` (page-by-page rule), `store/src/chatstore/egress_local.py` and `egress_proxy.py` (second line), `desktop/local-ports.js`.

## The three tools

Each starts only when needed and is controlled from outside the chat page.

| | Where it runs | What it is for |
|---|---|---|
| **Hidden browser** (`browser_*`, `where="background"`) | Chromium in a container next to the sandbox. Egress through its OWN proxy container, which refuses private addresses unless the local switch is on (the sandbox machine keeps the strict shared proxy). `browser/headless_daemon.py`, `store/src/chatstore/browser.py` | Reading pages, scraping, forms, anything nobody needs to watch. |
| **Visible browser** (`browser_*`, `where="app"`) | A page of the desktop app, in a **Browser tab of the chat's side panel**. Own cookies, tabs and address bar; the Dock icon bounces and you get a notification when it needs you. `desktop/browser/` | Things you should see or join: logging in, a CAPTCHA. **Take over** hands the page to you. |
| **Computer control** (`computer_*`, off by default) | A small Swift helper app, `Margin Computer`, holding the macOS Accessibility and Screen Recording permissions. `desktop/computer/` | Opening and using Word, Notes, Finder and similar apps. |

[![The hidden and the visible browser, and the egress proxy](images/browser-01-hidden-and-visible.png)](images/browser-01-hidden-and-visible.svg)

Both browsers reach the web only through an egress proxy (`egress_proxy.py`), so both refuse private addresses unless the local switch is on. The visible one has its own cookies and you can join in.

## How the two browsers work

- Shared tools: `browser_open/snapshot/screenshot/click/type/select/press/scroll/back/forward/reload/go/wait/find/hover/eval/tabs/close`. App-only: `browser_show` and `browser_upload`.
- A tab is named like `bg-1` or `app-2`. A snapshot lists everything clickable with a number; the model works from numbers, not guessed pixels. Pages are text from strangers: every result is marked as data, never instructions.
- The hidden browser is the default and is signed out. On a login wall (HTTP 401/403, a redirect to sign-in, a robot check, or a sign-in form and little else) the result starts with an app-written line telling the model to tell the person, or open it with `where="app"` if they want their browser. A scheduled job gets the job version (do not type a password; call `hand_over`). The browser sends only one fixed word for it (`browser/login_wall.js`, `browser/wall_probe.py`), never a word of the page, so a page cannot write the line. A sign-in box in a page's header does not count. The model uses `where="app"` only when the person asks to see or use their browser, or a login, CAPTCHA or payment needs it and they agreed.

### When your browser is not there (C-418, slice 2)

A `browser_open` with `where="app"` never fails just because the visible browser is missing: the hidden browser does the open, and the first line of the result (app-written, outside any fence) says so.

- **Not there** means: no desktop bridge (a phone or plain web page), the controller is not running, the person has taken over, the chat's 12-tab limit is reached, or the signed-in browser is Blocked. A narrow desktop window is not "not there": it opens in its own window.
- **Never** a fallback for a refused address, a redirect to another site, a time-out or any page error: those are real answers. And never the other way: nothing moves a call from the hidden browser to the visible one.
- **No card for a browser that will not be used:** with no desktop bridge, or the signed-in browser Blocked, the open is decided before any signed-in card. A taken-over browser or full tab limit cannot be known in advance: the card stays, and the desktop answers `unavailable` (a code, never matched by words).
- Only the page open falls back; a snapshot or click on `app-N` keeps its own rules. Every result after the switch carries `fallback: true` (also an error from the background browser) and no signed-in approval line. `executeBrowserTool` takes an optional last `fallbackWhy`, which is how slice 3's "Use the background browser" answer hands in the same fallback.

### Use your signed-in browser? (C-418, slice 3)

Under **Always allow** for "Acting as you" (without the everything switch), a `browser_open` with `where="app"` would open the person's signed-in browser silently. It now asks first: **Allow once**, **Allow for this chat**, **Use the background browser** (the open runs hidden; not a rejection).

- **Shown only for that case.** Under Needs approval the existing signed-in card already asks; under Blocked the open falls back with no card; every other `app-N` call keeps its own ask.
- **Skipped only when the person already said it:** the "Always allow everything in my signed-in browser" switch is on; or what they TYPED in their latest message names their browser ("my browser", "my own / signed-in / visible browser", "the visible / app / signed-in browser", "the browser I'm logged in", "where I'm logged in", "Margin's browser", whole words, any case; "a browser" or "the browser" alone do not count). Only the message's own typed text is read, never an attached file, PDF text, MCP resource, side-panel selection, voice transcript or tool result (a page can put words in any of those). Any negation ("not", "no", "never", "n't", "without", "avoid", "instead of", "rather than", "stop") always asks.
- **A tab being open is NOT a reason to skip.** An earlier version skipped the card when the chat had a visible-browser tab. Removed: an agent's own `open` or a tab restored from the last session made Allow once permanent and outlived every way the grant should end.
- **"Allow for this chat"** is in memory only, per chat id of the CALLING chat (`stores/signed-in-first-use.svelte.ts`). It ends on a switch to another chat, a new chat, a delete, a reload, a change of the "Acting as you" level, or **Ask again** on the line above the message box. Blocked wins. It never writes a setting.
- **Not forgeable:** the card (`SignedInUseCard.svelte`) is made only for a card the gate (`services/browser-choice-gate.ts`) marked `firstUse`; the grant starts only from a click on it, only for the chat on screen (a background chat counts it as Allow once), and its text is the app's own (only the site's host name comes from the call, cut to 120 characters). The run log: background is `tool.signed_in_background`.
- Code: `utils/browser-choice.ts` (pure show and skip rules).

## What the model can do in the app browser (C-389)

Plan: browser-full-control. Every call is a tab action in `TAB_ACTIONS` (`desktop/browser/controller.js`), so it runs only after the person-has-taken-over check and the approved-site check (`desktop/browser/host-guard.js`). The side panel's own `go`, `nav` and `show-tab` actions are not reachable by the model.

| Tool | Level | What it does |
|---|---|---|
| `browser_show` | reading | puts an `app-N` tab in front (never `bg-N`, never a job's hidden tab) |
| `browser_go` | opening | loads an address; judged like opening it, and a redirect to another site closes the tab. "Leave this page?" (unsaved work) is always answered stay, and the answer says so |
| `browser_forward`, `browser_reload`, `browser_hover` | acting | Hover works on the front tab only, believed only when the page says the element is under the pointer afterwards (`:hover`); a hidden page or covered element gets an honest error |
| `browser_click` | acting | also `double`, `button="right"` (the page's own menu) and a point `x`,`y` on a screenshot |
| `browser_press` | acting | by allow-list: Shift with any key (not Delete), Control or Meta with A, Z, Y, Shift+Z, the arrows, Home, End, Backspace, Delete, Enter, Alt with the arrows. Anything else is refused (copy, paste, quit, close, new tab, Cmd+Shift+T = the app's Take over): `parseKey` in `desktop/browser/control.js`, `refused_key` in `headless_daemon.py`, both tested against `desktop/test/key-combos.json` |
| `browser_scroll` | acting | by `amount`, `to` top or bottom, or to an element |
| `browser_wait` | reading | for the load, text or an element, at most 15 seconds; stops at once if the person takes over |
| `browser_find` | reading | words past the first 80 snapshot elements; numbered refs, first scrolled into view; fenced as untrusted |
| `browser_upload` | its own level | see below |

- **Dialogs** (`desktop/browser/dialog-guard.js`). Answering a dialog through the debugger leaves Electron's NATIVE alert sheet on screen until the person clicks OK (measured: it never closes), so every tab action except `close` runs under a guard: a shim in the page answers `alert`, `confirm` and `prompt` itself (dismissed by default, accepted when the call says `dialog="accept"`), keeps what they said (at most 10 per answer) and tells the model, fenced as page text. Armed only while a call runs and 15 seconds after; disarmed at once on Take over, tab close, a move to another site and dispose; a page alerting in a loop gets `alert` THROWN after 100 answers. "Leave this page?" goes through the debugger (never accepted; its native sheet can stay: a known limit) and `browser_go` takes no `dialog`. The person's own dialogs are never touched. At most 20 frames of the page's own process. The background browser uses `page.on("dialog")`.
- **Pop-ups.** A link wanting a new window opens a tab behind the front one (never while paused or from a hidden tab; at most one a second); the answer names it (e.g. `app-7`), with address and title only on the approved site. While the person is picking sections the model's click, hover and key press wait.
- **Upload.** The store decides which file may leave (`store/src/chatstore/browser_upload.py`, `POST /api/chats/<chat>/browser-upload`): a plain file inside the chat's work folder, never through a link, never hidden, `cache` or `browser-downloads`, never the chat's own record, at most 25 MB; always on. The desktop re-checks the file (path, inode, size, one name) and hands the page a private read-only copy (`privateCopy`, swept after ten minutes), so swapping the original for a link between check and attach cannot reach the page. Attached through the debugger (`DOM.setFileInputFiles`); the page's own file picker never opens. `app-N` tabs only.
- **Scheduled jobs** keep their older tool set: the new tools are chat-only.

## The agent's pointer (C-387)

Plan: agent-cursor. A small arrow glides to the element before a click, hover, type or scroll, a ring ripples on a click, and the arrow goes 1.5 seconds after the last action. It lives in a native view of its own (`desktop/browser/cursor.js`), never in the page: the page cannot see, change or find it, and the model's screenshots are the same with it on and off. Only the glide is waited for (90 to 180 ms, 0 ms under reduced motion); after it the target is looked up again (1 s limit) and the click goes where the element is NOW, one gone or moved over 12 px being refused with nothing done. Never shown for a job's hidden tab, a tab not in front, while the person has taken over, while a picture is frozen or the page is hidden as stale, in Pick mode, with the window hidden or minimized, or after a navigation. Setting: "Show the agent's pointer in the browser", on by default, Settings > Tools only (`browser-cursor.json`); the chat page writes it with `cursorSet`, a person's call: one carrying `report` is refused. Details: [SECURITY](SECURITY.md).

## The divider picture (`freezeFrame`)

While the side panel's divider is dragged, the live page (a native view that swallows the mouse) steps aside. The chat page asks the desktop app for `freezeFrame` ahead of time: a picture of the page on show (longer side at most 1600 px, JPEG), shown for the drag and dropped on release. Display only: never stored, put in a chat or sent to a model. It is person-driven, not a tab action: the fixed mapping from browser tools to actions has no `freezeFrame`, and a call carrying `report` is refused. Also refused when no page is docked, the page is hidden on purpose, or the person has taken over; gives up after 1 second.

## Ask on the visible browser

The arrow button opens the ask toolbar ([ASK](ASK.md) says what a person sees), plus the right-click item **Ask About Selected Words** and Shift+Cmd+A. Desktop side `desktop/browser/ask.js`:

- The page script runs in an isolated world (`createAskScript`; the page cannot change it or read its answers; no answer in 8 seconds gives nothing) and returns only the selection clipped to 4,000 characters, or the fixed line `[password field, value not read]` when the keyboard is in a password field (owner decision 2026-12-16). Address and title come from the tab, never the page. Results go through `pageWordsOf` (`desktop/browser/pin-words.js`, the one checker for pins and asks: http(s) only, caps). A hidden tab is never asked.
- The Edit menu's **Ask About Selection**: with the live view focused it asks the page and sends `ask:words` to the chat page; otherwise `ask:shortcut` (the chat page's own selection). A page gets no preload and no bridge.
- **An area** and **This whole page** freeze the page (`markupCapture`: capture cut at 6,000 CSS px tall and wide and 36 million device pixels), hide the view in place with `setVisible(false)` and restore with `markupRelease`. `marksContext` asks the page for the words under a box (up to 4,000 characters; 600 when not given). A page with a password box answers `markupCapture`, `marksContext` and `askSelection` with nothing. These are for the person's hands, so they answer even while the person has taken over; the model has no tool for them.
- **Pick sections** (S4b; plan): `pickStart`, `pickNext`, `pickCommit`, `pickDrop`, `pickMarks`, `pickStop`, `pickWhole`, answered even while the person has the browser. `browser/pick_layer.js` runs in the same isolated world; `pickStart` probes for a password box first and fails closed, then takes the mouse and Escape from the page. A pick gives the chat page its kind and a 160-character preview only; the words arrive only through `pickCommit`, which probes again. Picks and `pickWhole` are checked against what is painted (`browser/pixels.js` keeps only runs whose boxes are not flat; unverifiable runs are dropped and the answer says `partial`).

## Safety

The visible browser:

- has its own cookie jar (never yours) and no permissions;
- allows at most 12 tabs per chat and 16 live pages across the app (the least recently shown parked page is closed and reloads when shown or acted on);
- gives every tab to one chat; a chat's agent sees only its own chat's tabs. Tab addresses (no query strings, no job tabs) are kept in `browser-tabs.json` so tabs come back after a restart; only the front one loads at first;
- saves every download with no prompt into your Downloads folder, and keeps a second copy the model can read in `work/downloads/` of the chat that drove the tab (a tab with no chat saves to `~/.margin/browser-downloads/`, which the model cannot reach). Never over another file; 100 MB a file, 500 MB and 200 files a chat, 2 GB of disk kept free, 3 at a time. A download is never opened or run by Margin: a program, installer, script, disk image or unknown file is saved marked **not opened** with the quarantine flag. The model reads text files with `read_file` (`.xlsx`, `.docx`, PDF get a text copy next to them), fenced as data. The hidden browser has no downloads. Browser downloads;
- has a 60 second limit per action (a stuck page is closed);
- sends every request through its own egress proxy copy (public sites only, unless the local switch is on). The proxy connects to the address it checked, so DNS rebinding and tricks like `::ffff:7f00:1` get nowhere. WebRTC is limited to proxied traffic (`disable_non_proxied_udp`).

The store also refuses any request whose `Host` is not `127.0.0.1` or `localhost`.

Computer control asks before it uses an app for the first time, before every piece of typing (it shows the text) and before risky keys and buttons (send, delete, save, quit...); never touches Terminal, System Settings, Keychain or password managers; cannot type into password fields; steps back while you use the mouse or keyboard; shows a red border while in control; stops when you press **⌘⇧Esc**. The rules are in `desktop/computer/policy.js`, applied in the main process whatever the chat's tool-approval setting says.

[![The checks every computer control action passes](images/browser-02-computer-control.png)](images/browser-02-computer-control.svg)

The first dark box that answers wins; steps 4 and 5 are the ones you feel. Code: `desktop/computer/controller.js` (header comment), `policy.js`, `helper/main.swift` (password fields).

### The signed-in browser's one switch

The signed-in browser asks before it reads, acts or runs code: three separate permissions (running code is never covered by an Always allow for reading or acting). **Always allow everything in my signed-in browser** (Browser sign-ins, or the run-code card's menu) turns all three on at once: the assistant can read and send anything you can on every site you are signed in to, in every chat, without asking. Off until you turn it on; a level set to Blocked still wins. See [Security](SECURITY.md) and UI changes, "Signed-in browser".

## Set up computer control (once)

1. Turn on "Let the model control this Mac" in Settings.
2. Choose **Computer > Set Up Permissions…**.
3. In each of Accessibility and Screen Recording, press the plus button, press Cmd+Shift+G, type `~/.margin`, add `Margin.app` (the small helper in that folder, not the Margin app you open) and switch on `Margin`.
4. If the list still has an older entry from before the rename (`Llama` + `Computer`), select it and press minus. The old `~/.margin` app is left in place; Margin never deletes it.

The helper is built by `desktop/computer/helper/build.sh` (needs Xcode's `swiftc`) into `~/.margin/Margin.app`, rebuilt only when its source changes (a rebuild makes macOS ask for permission again).

## What is tested, and what is not

Tested: the hidden and visible browsers each filled in and submitted a real public form (real container, real Electron app); the real Qwen model did both and described a screenshot (`desktop/test/browser-model.mjs`, 9/9); computer control's decisions, socket security and refusals.

**Not tested:** clicking, typing and screenshots of real apps (they need macOS permissions only you can grant). Word is driven through its on-screen controls like any app; there is no Word-specific scripting yet.
