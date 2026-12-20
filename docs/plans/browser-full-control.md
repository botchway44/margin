# C-389: full browser control for the model (plan)

Owner, 2026-12-14: "the goal was it to have total control of the browser when given access which is given but now it says it cant". Later: "once everything is done, it has to allow opening. Lets build everything in one slice in one agent". ONE slice, ONE builder, upload included.

## What exists (origin/main)
- Model tools (`utils/browser-tool.ts`): open, snapshot, screenshot, click, type, select, press, scroll, back, eval, tabs, close. `BROWSER_TOOLS` also feeds `isBrowserTool` (the approval gate covers new names automatically).
- Actions only the person's side panel reaches (`controller.js`): `go`, `nav` back/forward/reload, `show-tab`. They run BEFORE the paused and expectHost checks. DO NOT wire them to the model; write NEW checked actions inside `TAB_ACTIONS` after the paused check.
- Scroll is a fixed 700 px; `key()` sends one key with no modifiers (the daemon's `keyboard.press` already takes "Control+A").
- Pop-ups become a tab behind the current one and the model is never told its name. Page dialogs (alert/confirm/prompt) hang until the 60 s timeout, which closes the tab. The debugger (CDP) is already used.
- Permission kinds: `signed-in-access.ts` (snapshot/screenshot "read", eval "code", other `browser_*` "act"); the store has its own lists in `connectors/signed_in.py` (`permission_reads`, `permission_own`); check screenshot is in the store's read list, fix if wrong. `OWN_LEVEL` in `connector-permissions.ts`.

## Tools to build
| Tool | Level | Note |
|---|---|---|
| browser_show {tab} | read | new tab action `show`; app tabs only, refuse bg-N and hidden job tabs |
| browser_go {tab,url} | act | new action `goto` after expectHost; through `guardOpen`/`canReach`; redirect to another site closes the tab like `open` |
| browser_forward, browser_reload | act | new tab actions (keep browser_back) |
| browser_scroll + amount / to ref / top / bottom | act | returns the new position |
| browser_press combos ("Meta+Shift+T") | act | `key()` parses `+` modifiers; refuse Cmd/Ctrl + C, V, X and Cmd+Q/W |
| browser_wait {tab, for: load/text/ref, ms<=15000} | read | stays under the 60 s timeout; stops if paused |
| browser_find {tab,text} | read | matches as refs plus scroll into view; fenced as page text |
| browser_hover {tab,ref} | act | click without mouseDown |
| click double / right | act | clickCount / button |
| page dialogs | act | CDP `Page.javascriptDialogOpening`; daemon `page.on('dialog')`; text fenced as page data; default dismiss |
| pop-ups, new tabs | - | new tab id on the driving run; result names it ("opened app-7"); rules stay (refused while paused or from hidden tabs; max 1 per second) |
| browser_upload {tab,ref,file} | own level | HIGH: a local file leaves the machine |
| click at x,y; drag and drop | act | last, only if time allows |

### browser_upload
- The file must be inside the chat's `work/` folder; the store resolves it (`chatdirs.real_dir`, the file tools' `inside()`); refuse `..`, symlinks, outside absolutes, `browser-downloads/`, `cache/`; size cap.
- App browser attaches via debugger (`DOM.setFileInputFiles`); background only if the sandbox sees the work folder, else app only.
- Own level in `OWN_LEVEL` and store `permission_own`. OWNER DECISION 2026-12-14: with the "everything" switch ON upload is allowed without asking; off, it asks and the card names the file AND the site. The path fence is always on. Blocked beats the switch.

## Traps (every new action keeps these)
1. **Take over (paused):** model actions go inside `TAB_ACTIONS` after the paused check, never in the early block for the side panel.
2. **expectHost:** `movedAway` before acting, `check()` before each input, `afterAct`/`stayed` after; `goto` uses `guardOpen`.
3. **Blocked beats everything**, including the everything switch: go through `signedInUse`/`decideSignedIn`; add each tool to the store's groups; read tools in both READS and `permission_reads`; unlisted defaults to "changes".
4. Tab names via `parseTab`; browser_show refuses bg-N and hidden tabs.
5. Page text (find, wait, dialog) carries `UNTRUSTED_NOTE`.
6. `QUIET`: show, find, wait, hover go in it; goto, nav, click variants wait for downloads.
7. Scheduled jobs use the store's own schemas (`connectors/web.py`): add there or say chat-only.

## How the model learns the tools exist
Names in `BROWSER_TOOLS`; one-line description each; browser_open says "to put a tab in front of the person, call browser_show"; browser_tabs marks the shown tab ("app-2 (shown)"). Update `docs/BROWSER-AND-COMPUTER.md` tool list and `docs/SECURITY.md` levels paragraph.

## Definition of done
- Unit: `toRequest`/`formatBody` per tool; `signedInUse` kinds; key parser refuses clipboard combos; daemon actions; each action refused while paused and after the tab moved site; upload path fence; upload without asking only with the switch on, refused when Blocked.
- ONE real-Electron e2e `desktop/test/browser-control.mjs` (`support/rig.mjs`, `makeBrowser({ network: { allow, proxy: false } })`, local fake pages, no real sites) at 1440, 1024, 768, 390, asserting STATE: active tab changes after show; goto and redirect-closes; reload/forward; scroll values; alert dismissed; pop-up reported as app-N; Take over refuses every new tool; Blocked refuses with zero desktop calls; a file input receives the file's bytes; outside path refused with no desktop call; no overflow; `--workers=1 --retries=0`.
- svelte-check 0 errors, desktop node tests, relevant store tests, mutation by FILE BACKUP on the paused guard and the upload fence.
