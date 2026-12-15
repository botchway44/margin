# C-389: full browser control for the model (plan)

Owner, 2026-12-14: "the goal was it to have total control of the browser when given access which is given but now it says it cant". Later: "once everything is done, it has to allow opening. Lets build everything in one slice in one agent". So ONE slice, ONE builder, everything below, upload included.

## What exists (read from origin/main)
- Model tools (`ui/apps/chat/src/lib/utils/browser-tool.ts`): open, snapshot, screenshot, click, type, select, press, scroll, back, eval, tabs, close. `toRequest` ~:47-98, reply text ~:127-172, descriptions ~:184-247. `BROWSER_TOOLS` list at :14-27 also feeds `isBrowserTool` (the approval gate covers new names automatically).
- Actions only the person's side panel reaches (`desktop/browser/controller.js`): `go` (:930), `nav` back/forward/reload (:943), `show-tab` (:953). They run BEFORE the paused check (:964) and the expectHost check (:977) and act on the tab on screen. DO NOT wire them to the model. Write NEW checked actions inside `TAB_ACTIONS` (:878), after the paused check, like click/type.
- Scroll is fixed 700 px (controller.js ~:1037; `headless_daemon.py` ~:186). `key()` (~:680) sends one key, no modifiers (the background daemon's keyboard.press already takes "Control+A").
- Pop-ups (setWindowOpenHandler ~:527) become a tab behind the current one; the model is never told its name. Page dialogs (alert/confirm/prompt) are not handled: they hang until the 60 s timeout, which closes the tab (~:848). The debugger (CDP) is already used (~:718).
- Permission kinds: `signed-in-access.ts` ~:37,71-83 (snapshot/screenshot "read", eval "code", other browser_* "act"); the store keeps its own lists in `connectors/signed_in.py` (`permission_reads`, `permission_own`); screenshot is "read" in the UI but may be missing from the store list: check, fix if wrong. Decision path `index.svelte.ts` ~:1111-1128 (`signedInUse` / `decideSignedIn`). `OWN_LEVEL` in `connector-permissions.ts` ~:59.

## Tools to build
| Tool | Level | Where | Note |
|---|---|---|---|
| browser_show {tab} | read | new tab action `show` in TAB_ACTIONS; calls showTab | app tabs only; refuse bg-N and hidden job tabs |
| browser_go {tab,url} | act | new action `goto` after the expectHost check; result through `guardOpen`; `canReach` | a redirect to another site closes the tab like `open` |
| browser_forward, browser_reload | act | new tab actions (keep browser_back) | finish with afterAct(where()) |
| browser_scroll + amount / to ref / top / bottom | act | toRequest, controller, daemon | return the new scroll position |
| browser_press combos ("Meta+Shift+T") | act | key(): parse `+` into modifiers; daemon works already | refuse Cmd/Ctrl + C, V, X and Cmd+Q/W (the person's clipboard, quitting) |
| browser_wait {tab, for: load/text/ref, ms<=15000} | read | page-script poll; daemon wait_for_* | stays under the 60 s action timeout; stop if paused |
| browser_find {tab,text} | read | page script: matches as refs plus scroll into view | reply goes through guardRead / stayed; fenced as page text |
| browser_hover {tab,ref} | act | click() without mouseDown | |
| click double / right | act | clickCount / button in click(); daemon dblclick / button | |
| page dialogs | act | app: CDP Page.javascriptDialogOpening; daemon page.on('dialog') | report dialog text fenced as page data, default to dismiss so the tab never hits the timeout |
| pop-ups, new tabs | - | setWindowOpenHandler: put the new tab id on the driving run; formatBody names it ("opened app-7") | rules stay: refused while paused, refused from hidden tabs, at most 1 per second |
| browser_upload {tab,ref,file} | own level | see below | HIGH: a local file leaves the machine |
| click at x,y; drag and drop | act | sendInputEvent | last, only if time allows; ref clicks cover nearly everything |

### browser_upload
- The file must be inside the chat's `work/` folder; the store resolves the path (`chatdirs.real_dir`, the same `inside()` check the file tools use). Refuse `..`, symlinks, absolute paths outside, `browser-downloads/`, `cache/`; size cap.
- App browser attaches through the debugger (`DOM.setFileInputFiles`). Background browser: `set_input_files` only if the sandbox can see the work folder; otherwise app only.
- Own level in `OWN_LEVEL` and the store's `permission_own`. OWNER DECISION 2026-12-14: with the "everything" switch ON, upload is allowed without asking (the switch exists so prompts do not come back); with it off it asks, and the card names the file AND the site. The path fence stays always. Blocked still beats the switch.

## Traps (every new action keeps these)
1. Take over (paused): every new model action goes inside TAB_ACTIONS after the paused check, never in the early block that serves the side panel.
2. expectHost: `movedAway` before acting, `check()` before each input event, `afterAct`/`stayed` after. `goto` uses `guardOpen`.
3. Blocked beats everything, including the "everything" switch: new tools go through `signedInUse`/`decideSignedIn`; add each to the store's known groups; a read tool must be in both READS and `permission_reads`; unlisted defaults to "changes" (safe).
4. Tab names app-N / bg-N through `parseTab`; browser_show refuses bg-N and hidden tabs.
5. Page text (find, wait, dialog text) carries UNTRUSTED_NOTE.
6. `QUIET` (:840): show, find, wait, hover go in it; goto, nav and click variants wait for downloads.
7. Scheduled jobs use the store's own schemas (`connectors/web.py`): add the tools there too or say they are chat-only.

## How the model learns the tools exist
Names in BROWSER_TOOLS; one-line description each in buildBrowserToolDefinitions; browser_open description says "to put a tab in front of the person, call browser_show"; browser_tabs marks the tab on screen ("app-2 (shown)", `active` is already returned ~:962). Update docs/BROWSER-AND-COMPUTER.md (~:27 tool list) and docs/SECURITY.md (~:84 levels paragraph).

## Definition of done
- Unit: toRequest and formatBody for each tool; signedInUse kinds; key parser refuses clipboard combos; daemon actions; each new action refused while paused and refused once the tab moved to another site; upload path fence (.., symlink, absolute, downloads, cache, size); upload allowed without asking only with the switch on, always refused when Blocked.
- ONE real-Electron e2e `desktop/test/browser-control.mjs` (helpers `support/rig.mjs` launch/WIDTHS, `makeBrowser({ network: { allow, proxy: false } })` serving local fake pages as `browser-downloads.mjs` does; NO real sites) at 1440, 1024, 768, 390, asserting STATE: the panel's active tab id changes after browser_show; goto lands and a redirect to another site closes the tab; reload and forward work; scroll values; an alert is dismissed without a crash; a pop-up is reported as app-N; Take over refuses every new tool; Blocked refuses with zero desktop calls; a local form page with a file input receives the file's bytes; a path outside the folder is refused with no desktop call; no horizontal overflow; `--workers=1 --retries=0`.
- svelte-check gate 0 errors, desktop node tests, relevant store tests (whole store suite once at the end), mutation by FILE BACKUP on at least the paused guard and the upload fence.
