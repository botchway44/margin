# Interactive explanations (issue 641, board C-320)

The model writes a small HTML page. Margin shows it in a locked box inside the chat, after testing it in a hidden copy of the same box. This is the plan and threat list; the Opus security review reads it first.

Risk: HIGH. The page is code a model wrote, and the model also reads web pages, mail and files written by strangers, so its output is untrusted.

## (a) How code blocks are drawn today, and where this plugs in

Fenced code becomes `<pre><code class="language-x">` in one unified markdown pipeline. `plugins/rehype/pre-transform.ts` turns a fence with a given language into a `<pre class>` (mermaid and svg are one-liners on it); after the HTML is in the page, `MarkdownContent.svelte` renders mermaid/svg blocks into unrendered `pre`s. A still-streaming fence is NOT rendered, so a page never runs half written. New block, same mechanism: `plugins/rehype/explain-pre.ts` (language `explain-html`, class `explain-html-block`) and `markdown-explain.ts` (`renderExplainBlocks`), mounting `ExplainFrame.svelte`. The source stays in `data-explain-source`.

## (b) Threat list and the exact sandbox

ONE place builds the box: `ui/apps/chat/src/lib/explain/sandbox.ts`; the component and tests import from there. Core files in `explain/` use only relative imports and erasable TypeScript so Node tests, the eval and the e2e import the same code.

- `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc=...>`. Never `allow-same-origin` (the page would get the app's origin, storage and store token), `allow-forms`, `allow-popups`, `allow-top-navigation*`, `allow-downloads`, `allow-modals`, `allow-pointer-lock`, `allow-presentation`.
- `srcdoc` starts with a CSP meta written by us BEFORE any model text: `default-src 'none'; script-src 'nonce-<one-time per page>'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'`.
- The sanitizer (parse5, a real parser) rebuilds the page: drops `meta`, `base`, `link`, `iframe`, `frame`, `frameset`, `object`, `embed`, `applet`, `portal`, `script[src]`; unwraps `form`; drops address attributes (`src`, `srcset`, `href`, `action`, `formaction`, `poster`, `data`, `background`, `ping`...) unless a `data:image/` url or a `#fragment`; removes `@import` and non-`data:` `url(...)` from styles. Inline scripts and `<style>` stay (the point of the page).
- Caps: source 40,000 characters (`MAX_SOURCE_CHARS`, larger is refused with the fallback); hidden test must say "ready" within 4 s; once shown, the page sends its height every second and 5 s of silence removes the box; height clamped to 640 px.
- Channel: page to host only, `postMessage`, kinds `ready`, `error`, `height`. The host checks `event.source === frame.contentWindow`, shape and types, clamps numbers, cuts strings to 300 characters, and NEVER evaluates, renders or navigates on anything received. The host sends the page nothing. Theme is a dark flag baked into the srcdoc.

| # | Attack | Stopped by |
|---|---|---|
| 1 | read or write the app's DOM, storage, store token | no `allow-same-origin` (opaque origin) |
| 2 | `fetch`, XHR, WebSocket, beacon | CSP `connect-src 'none'`, `default-src 'none'` |
| 3 | load image, script, font, css from the internet | CSP plus sanitizer |
| 4 | navigate the app | no `allow-top-navigation`; Electron `will-navigate` |
| 5 | navigate the frame itself | address attributes, meta and base stripped; Electron `will-frame-navigate` refuses sub-frame addresses other than `about:srcdoc`/`about:blank` |
| 6 | open a window | no `allow-popups`; `setWindowOpenHandler` denies |
| 7 | submit a form | form unwrapped; no `allow-forms`; `form-action 'none'` |
| 8 | nested frames, `object`, `embed` | removed; `frame-src 'none'` |
| 9 | `<base>`, `<meta http-equiv>` | removed; our CSP is first |
| 10 | endless loop to freeze the app | hidden test time limit; own renderer process; heartbeat watchdog; real kill (see findings) |
| 11 | forge host messages | `event.source`, shape, clamps, truncation |
| 12 | download, pointer lock, dialog, fullscreen | sandbox lacks those flags |
| 13 | prompt injection writes a hostile page | all of the above holds for any page; the page cannot see the chat; the repair prompt carries error text only, never the page |
| 14 | injection in the error text sent to the model | cut to 300 characters per line, 5 lines, quoted as data |

Electron (`desktop/main.js`): `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; `setWindowOpenHandler` returns `deny`; this PR adds `will-frame-navigate` through the tested `isAllowedFrameUrl` in `desktop/lib.js`. The chat page has no CSP of its own (a `srcdoc` frame would inherit one, only stricter).

Not covered: a page can burn CPU in its own process until the watchdog removes it; a page can draw misleading text (shown in a labelled box, "Made by the model, runs only in this box").

## (c) The test before the page is shown

`preflight.ts` builds the same srcdoc in a hidden off-screen iframe (same sandbox, `aria-hidden`). Our reporter (runs before the model's code) records uncaught errors, rejections, `console.error` and CSP violations, waits for `load` plus 300 ms of DOM quiet (at most 2 s), and sends `ready` with the visible element count, controls and height. `judge.ts` passes only with no error, at least 3 visible elements, height above 0, and, when the source uses an input, button, `slider()` or `stepper()`, at least one control. No `ready` in 4 s fails with "the page never finished (probably an endless loop)". Then the box is shown in a fresh frame.

## (d) Repair loop

`settle.ts` (pure): test; on failure send the model only the error text, ask for one corrected `explain-html` block; at most 2 repairs; then the fallback card ("I couldn't draw this." with "View the code" as plain `textContent`). Progress says "Checking this drawing" / "Fixing this drawing (try 1 of 2)". The call is `services/explain-repair.service.ts` (one non-streaming request). Results are kept in memory per page, not saved into the stored message.

## (e) Helpers and the instruction

Injected by us, no internet: `slider(...)`, `chart(id, series)` (SVG lines), `stepper(steps)` (Back/Next, "Step 2 of 5"), all with 44 px controls. The instruction (`explain/instructions.ts`, about 30 lines, one example) is its own labelled system-message part (`explain`) right after the principles, so the Context tab counts it and it stays identical each request (prompt cache). It says: use a page ONLY when the person asks to see, play with or explore something; otherwise answer in words.

## (f) The eval

`desktop/test/explain-eval.mjs` + `explain-eval/prompts.json` (20 concept prompts). Offline: `--pages <dir>` scores `<id>.html` (preflight passes in real Chromium, no errors, a control that changes the picture, within the size limit). Model mode (`--generate --url`) is the only part calling a model, needs the flag, and refuses the owner's running server without `--i-mean-the-live-server`. Fixtures: good and bad pages (endless loop, thrown error, empty body, `fetch()`, `window.top.location`, reading the parent, form submit, `window.open`, `<meta refresh>`, `<base>`, `<iframe>`).

## Tests (red first)

Unit (`explain-*.test.ts`): sanitizer and srcdoc builder (every attack fixture blocked or removed, asserted on the string), message validator, judge, settle loop, instruction text. Desktop node test `isAllowedFrameUrl`. E2E `desktop/test/explain-html.mjs` (real Electron, production build, 1440/1024/768/390): sandbox attribute exactly `allow-scripts`; slider changes the value; bad pages give the fallback; repair settles; attack fixtures never change the host, navigate, reach a canary or open a window; the host stays responsive in an endless loop; no overflow; 44 px at 390. Mutation by file backup: empty `SANDBOX_ATTR` or remove the CSP; the attack e2e goes red.

## What the build found, and the security review's fixes

- **WebRTC leaked** (STUN to a UDP canary; no CSP governs WebRTC). Fixed in `desktop/main.js`: `setWebRTCIPHandlingPolicy('disable_non_proxied_udp')` and permission handlers granting only the main frame. Also stripped: dns-prefetch/preconnect/prefetch/prerender links, `<a ping>`; only allowlisted elements survive; `image-set()`, `cross-fade()`, `element()`, `paint()` removed from styles.
- **The loop check is a hint, not a protection** (`while (1 > 0)` bypasses it). The protection is a REAL kill: on the 4 s limit or 5 s watchdog the page calls `window.desktop.explain.killFrame(name)`; `desktop/explain-kill.js` accepts it only from the window's top frame, for a frame of this window whose process differs from the app's, and ends that process. Frames in the box have no bridge. Proven in `explain-kill.mjs` (the app stays responsive, the next drawing works); a killed process also ends other drawings sharing it (they fall back by their own watchdog).
- `will-frame-navigate` refuses every sub-frame address except `about:srcdoc`/`about:blank`. The repair prompt writes `<` and `&` out of the error text and cuts it to 1000 characters; at most 5 drawings per message; hidden tests run one at a time. `DialogCodePreview.svelte` ran model HTML with no policy: fixed in C-321 ([code-preview-csp.md](code-preview-csp.md)).

## Second review round (fixes)

- **A page could dodge the kill by renaming its frame.** `explain-kill.js` now records each frame object at creation (direct children of the top frame, first host-assigned `explain-<hex>` name wins) and kills that object's process (`explain-kill.mjs` checks 1b to 3b).
- **TURN over TCP/TLS leaked** (50 connections). The reporter script removes `RTCPeerConnection` and the other WebRTC classes (non-configurable). After 0; mutation 41, red.
- **A frame the drawing makes inside itself leaked** (a script-made `srcdoc` iframe running TURN: 13 connections; `will-frame-navigate` does not see it). Fix: `nodeIntegrationInSubFrames: true` and `desktop/preload.js` runs in every frame, removing the WebRTC classes and exposing NO bridge. After 0; mutation (`false`) 13, red.
- **A `javascript:` frame still leaked** (reviewer, Electron 38.8.6), so the policy is nonce-based: `script-src 'nonce-<16 random bytes per page>'` (`cspFor(nonce)`), the nonce put on every script (replacing any the model wrote); frames made inside inherit it. **Rule change: inline event handlers (`onclick=` etc.) no longer run; the sanitizer drops them and the instruction tells the model to use `addEventListener`.** Proof: `realm-jsurl` fixture plus a POSITIVE CONTROL (the same TURN page in a plain window reaches the canary). The "direct child only" rule in `will-frame-navigate` does NOT stop nested srcdoc or `javascript:` frames.
- Not done: ending a process the moment a nested frame is created; a `preview-` frame is not tracked by the kill. **Unproven:** DNS (not claimed covered); the voice tab (`getUserMedia`) after the preload change.
- `desktop/lock-down.js` `lockDownChatWindow(webContents, session, hooks)` holds the wiring (WebRTC policy, permissions, window-open denial, `will-frame-navigate`, frame registry); removing any of its six calls turns `lock-down.test.js` red.
- A drawing that goes silent after another's process was ended shows "Another drawing froze, so this one was stopped too." with Redraw. Repair runs only for the live message (older ones show the fallback with Try again); results kept per page hash, at most 200.

## Not in this slice

SVG-only block, a "Fix it" button, saving a drawing as a file, saving a repaired page into the message, a settings switch for the instruction, the Qwen eval numbers.

## Third review round (found in the code preview review of PR #650, fixed there for drawings too)

- **A script could carry the page's own nonce to an address** (copied-nonce remote `src`, `import(url)`, `modulepreload`, `preload as=script` reached an HTTP canary). Fix: a second policy meta, `script-src 'unsafe-inline'` (no addresses), from `policyMetas(nonce)`; both enforced. Fixture `bad-nonce-copy.html`; see [code-preview-csp.md](code-preview-csp.md).
- **Style text could close its element** (`</@import;style>` became `</style>`). `cleanCss` repeats until stable and writes `<` as `\3c `.
