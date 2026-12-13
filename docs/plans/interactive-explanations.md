# Interactive explanations (issue 641, board C-320)

The model writes a small HTML page. Margin shows it in a locked box inside the chat, after testing it in a hidden copy of the same box. This file is the plan and the threat list; the Opus security review reads it first.

Risk: HIGH. The page is code a model wrote, and the model also reads web pages, mail and files written by strangers, so its output is untrusted.

## (a) How code blocks are drawn today, and where this plugs in

- `MarkdownContent/markdown-processor.ts` builds one unified pipeline. Fenced code becomes `<pre><code class="language-x">`.
- `plugins/rehype/pre-transform.ts` (`createPreTransform(language, class)`) turns a fence with a given language into `<pre class="...">` holding the raw text and the highlighted code (kept for the source view). `mermaid-pre.ts` and `svg-pre.ts` are one-liners on top of it. `enhance-*-blocks.ts` then wraps the `pre` with a header and buttons.
- After the HTML is in the page, `MarkdownContent.svelte` calls `renderMermaidDiagrams(container)` and `renderSvgDiagrams(container)` (`markdown-diagrams.ts`). They find `pre.<class>:not([rendered])`, mark it, and draw into it. A fence that is still streaming is NOT in the rendered blocks (`incompleteCodeBlock`), so a page is never run half written.
- New block, same mechanism: `plugins/rehype/explain-pre.ts` (language `explain-html`, class `explain-html-block`, no enhancer) and `markdown-explain.ts` (`renderExplainBlocks`), which mounts `ExplainFrame.svelte` into each unrendered `pre`. The source stays in `data-explain-source`.

## (b) Threat list and the exact sandbox

ONE place builds the box: `ui/apps/chat/src/lib/explain/sandbox.ts`. The component and the tests import the attribute value and the builder from there. Core files in `explain/` use only relative imports and erasable TypeScript, so the Node tests, the eval and the e2e import the very same code.

The box:

- `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc=...>`. Never `allow-same-origin` (the page would get the app's origin, storage and the store token), `allow-forms`, `allow-popups`, `allow-top-navigation*`, `allow-downloads`, `allow-modals`, `allow-pointer-lock`, `allow-presentation`.
- `srcdoc` starts with `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'">`, written by us BEFORE any model text. A policy cannot be removed by later script.
- The sanitizer (parse5, a real HTML parser, not regexes) rebuilds the page: drops `meta`, `base`, `link`, `iframe`, `frame`, `frameset`, `object`, `embed`, `applet`, `portal`, `script[src]`; unwraps `form` (its controls stay, the form goes); drops `src`, `srcset`, `href`, `xlink:href`, `action`, `formaction`, `poster`, `data`, `background`, `ping` unless the value is a `data:image/` url (img src) or a `#fragment` (svg `use`); removes `@import` and non-`data:` `url(...)` from styles. Inline `<script>`, inline `on*` handlers and inline `<style>` stay: they are the point of the page, and the CSP allows only inline.
- Size cap: 40 000 characters of source (`MAX_SOURCE_CHARS`). Larger: refused, fallback shown.
- Run-time cap: a hidden test run must say "ready" within 4 s (2 s of quiet after load is the target); after it is shown, the page sends its height every second, and 5 s of silence (a frozen page) removes the box and shows the fallback.
- Height: clamped to 640 px by the host.
- Channel: page to host only, `postMessage`, three kinds: `ready`, `error`, `height`. The host listener checks `event.source === frame.contentWindow`, checks the shape and types, clamps numbers, cuts strings to 300 characters, ignores everything else, and NEVER evaluates, renders as HTML, or navigates on anything it receives. The host sends the page nothing.
- Theme: a dark flag is baked into the srcdoc (no channel back).

Threats and what stops each one:

| # | Attack in the model's page | Stopped by |
|---|---|---|
| 1 | read or write the app's DOM, storage, store token (`parent.document`, `top`) | no `allow-same-origin`: the frame has an opaque origin, access throws |
| 2 | `fetch`, XHR, WebSocket, `EventSource`, beacon | CSP `connect-src 'none'` (+ `default-src 'none'`) |
| 3 | load an image, script, font, css from the internet (tracking pixel, exfiltration in the url) | CSP `img-src data:`, `script-src 'unsafe-inline'`, `style-src 'unsafe-inline'`, `default-src 'none'`; sanitizer drops the attributes |
| 4 | navigate the app (`top.location`, `parent.location`, `target=_top`) | sandbox without `allow-top-navigation`; Electron `will-navigate` for the main frame |
| 5 | navigate the frame itself to a site (`location.href`, `<meta refresh>`, `<a href>` click) | meta, base and `href` stripped; Electron `will-frame-navigate` refuses any sub-frame address other than `about:srcdoc` / `about:blank` |
| 6 | open a window or popup (`window.open`, `target=_blank`) | sandbox without `allow-popups`; Electron `setWindowOpenHandler` already denies |
| 7 | submit a form (own form or one made by script) | form unwrapped; sandbox without `allow-forms`; CSP `form-action 'none'` |
| 8 | nested frames, `object`, `embed` to load a page | removed; CSP `frame-src 'none'`, `default-src 'none'` |
| 9 | `<base href>` to turn relative urls into attacker urls; `<meta http-equiv>` to weaken the policy | removed; our CSP is first |
| 10 | endless loop or heavy work to freeze the app | hidden test with a time limit; sandboxed frames without `allow-same-origin` run in their own renderer process in Chromium (the e2e proves the host stays responsive); heartbeat watchdog while shown |
| 11 | forge messages to the host (fake `ready`, huge `height`, giant `error` text) | host checks `event.source`, shape, clamps and truncates; a forged message can only make a SANDBOXED page show or fail |
| 12 | download a file, lock the pointer, show a dialog, go fullscreen | sandbox lacks `allow-downloads`, `allow-pointer-lock`, `allow-modals` |
| 13 | prompt injection: a web page makes the model write a hostile explanation | everything above holds for any page; the page cannot see the chat; the repair prompt carries the error text only, never the page |
| 14 | the error text sent to the model carries an injection | it is cut to 300 characters per line, 5 lines, quoted as data, and the model is told it is an error report |

Electron (`desktop/main.js`): `webPreferences` are `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; `setWindowOpenHandler` returns `deny`; `will-navigate` handles the main frame only. Sub-frame navigation was not guarded, so this PR adds `will-frame-navigate` (Electron 38 has it) through one tested function, `isAllowedFrameUrl` in `desktop/lib.js`. The chat page has no CSP of its own (a `srcdoc` frame would inherit one and the intersection would only be stricter).

Not covered, said plainly: a page can burn CPU inside its own process until the watchdog removes it; a page can draw misleading text (it is shown inside a labelled box, "Made by the model, runs only in this box").

## (c) The test before the page is shown

`preflight.ts` builds the same srcdoc, puts it in a hidden iframe (off screen, same width, `aria-hidden`, same sandbox), and listens. The in-page reporter (written by us, runs before the model's code) records uncaught errors, unhandled rejections, `console.error`, and CSP violations ("tried to reach the internet"), then waits for `load` and 300 ms without DOM changes (at most 2 s), and sends `ready` with the count of visible elements, controls, and the height. `judge.ts` (pure) passes only when: no error, at least 3 visible elements, height above 0, and (when the source uses an input, a button, `slider()` or `stepper()`) at least one control exists in the DOM. A page that never says `ready` within 4 s fails with "the page never finished (probably an endless loop)". Then the box is shown for real (a fresh frame).

## (d) Repair loop

`settle.ts` (pure, takes `preflight` and `ask` as arguments): test the page; on failure send the model only the error text (never the page), ask for one corrected `explain-html` block; at most 2 repairs; then the fallback. The fallback is a plain card: "I couldn't draw this." and a "View the code" button; the code appears as plain text (`textContent`) below it. While waiting the card says "Checking this drawing" / "Fixing this drawing (try 1 of 2)". The model call is `services/explain-repair.service.ts` (one non-streaming request to the chat model, with the explanation text so far as context). The result is kept in memory per page (so scrolling does not repeat it). It is not saved into the stored message (see "Not done").

## (e) Helpers and the instruction

Injected by us, no internet: `slider(label, min, max, step, onChange, initial)`, `chart(id, series)` (SVG lines, `series = [{label, points: [[x, y], ...]}]`), `stepper(steps)` (`[{title, text, draw}]`, Back / Next with "Step 2 of 5"), all with 44 px controls. The instruction text (`explain/instructions.ts`, about 30 lines, one worked example) goes into the system message as its own labelled part (`explain`) right after the principles, so the Context tab counts it and the text stays identical every request (prompt cache). It says: use a page ONLY when the person asks to see, play with or explore something; otherwise answer in words.

## (f) The eval

`desktop/test/explain-eval.mjs` + `desktop/test/explain-eval/prompts.json` (20 concept prompts). Offline mode: `node explain-eval.mjs --pages <dir>` scores `<id>.html` files: renders (preflight passes in real Chromium), no errors, has a control that changes the picture (it moves the first range input and compares the drawing), within the size limit. Model mode (`--generate --url <chat server>`) is the only part that calls a model, refuses to run without the flag, and refuses the owner's running server unless `--i-mean-the-live-server` is also given. Tests use fixture pages: good ones and bad ones (endless loop, thrown error, empty body, `fetch()`, `window.top.location`, reading the parent, form submit, `window.open`, `<meta refresh>`, `<base>`, `<iframe>`).

## Tests (red first)

- Unit (`tests/unit/explain-*.test.ts`): sanitizer and srcdoc builder (every attack fixture ends up blocked or removed, asserted on the string), message validator, judge, settle loop, instruction text.
- Desktop node test: `isAllowedFrameUrl`.
- E2E `desktop/test/explain-html.mjs` (real Electron, throwaway stack, production build, 1440/1024/768/390): sandbox attribute is exactly `allow-scripts`; the slider changes the drawn value; bad pages give the fallback; repair state shows and settles; attack fixtures through the same builder never change the host, navigate, reach a canary server, or open a window; the host stays responsive during an endless loop; no horizontal overflow; 44 px targets at 390.
- Mutation by file backup: empty `SANDBOX_ATTR` / remove the CSP in `sandbox.ts`; the attack part of the e2e must go red.

## What the build found, and the security review's fixes (read by the reviewer)

- **WebRTC leaked.** A page with `new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:<port>'}]})` sent STUN packets (16 in one run, 12 in another) to a UDP canary: no content security policy governs WebRTC. Fixed in `desktop/main.js`: `setWebRTCIPHandlingPolicy('disable_non_proxied_udp')` and permission request/check handlers that grant only the main frame (`isMainFramePermission`, tested). After the fix: 0 packets. Mutation by file backup (policy line removed): `explain-kill.mjs` check 9 goes red with 12 UDP packets. (The direct-frame harness in `explain-html.mjs` did not leak even without the fix, so the chat flow in `explain-kill.mjs` is the check that matters.) `<link rel=dns-prefetch/preconnect/prefetch/prerender>` and `<a ping>` are stripped (fixture `bad-hints`, 0 hits); only elements on an allowlist survive, so `fencedframe`, `webview`, `video`, `audio`, `map` and anything unknown are dropped; `image-set()`, `cross-fade()`, `element()` and `paint()` are removed from styles.
- **The loop check is a hint, not a protection.** `explain/endless-loop.ts` is bypassed by `while (1 > 0)`, a loop in a timer, and so on. The protection is a REAL kill: when the hidden test's time limit (4 s) or the shown frame's watchdog (no height message for 5 s) fires, the page calls `window.desktop.explain.killFrame(name)`; the main process (`desktop/explain-kill.js`) accepts it only from the window's own top frame, only for a name of the shape `explain-<16 hex>` that exists in this window, and only for a frame whose process differs from the app's, then ends that process. Frames inside the box have no bridge (checked). Proven in `explain-kill.mjs`: a page that passes the hidden test and loops 6 s later is ended (the card falls back "The page stopped responding." after about 11 s), its process is gone, the app page stays alive and responsive, and the next drawing draws in a new process with a working slider.
- A killed process also ends any other drawing that shares it (they fall back by their own watchdog). A probe showed a plain sandboxed `srcdoc` iframe (what the code runner and the code preview make) in a different process from the looping frame, so they are not hit in that probe.
- Playwright cannot follow a killed frame ("Frame has been detached", then "page crashed"), so the kill checks are their own spec and ask the app directly after the kill.
- A sandboxed frame can navigate itself; `will-frame-navigate` in `desktop/main.js` refuses every sub-frame address except `about:srcdoc` and `about:blank`. Mutation (handler renamed): `explain-kill.mjs` check 9 goes red (`GET /self` reached the canary).
- Mutation of the box itself: `SANDBOX_ATTR` with `allow-same-origin` goes red (box check, and the host freezes in the loop frame); the policy replaced by `default-src *` goes red (canary got GET /fetch, /pixel, /ws, POST /beacon).
- The repair prompt writes `<` and `&` out of the error text and cuts it to 1000 characters; at most 5 drawings per message (the rest are shown as code); hidden tests run one at a time.
- Same pattern elsewhere (tracked separately): `DialogCodePreview.svelte` runs model HTML with no content security policy.

## Second review round (fixes)

- **A page could dodge the kill by renaming its own frame.** The kill no longer looks a frame up by its current name. `desktop/explain-kill.js` records each frame object at creation (`frame-created` / `did-start-navigation`, direct children of the top frame only, first to take a host-assigned `explain-<hex>` name wins) and kills that recorded object's process. Unit cases (rename, name takeover, nested frame, main-process refusal) in `desktop/test/explain-kill.test.js`; real proof in `explain-kill.mjs` (`e2e/renamed-loop.html` renames itself, loops after 6 s, and is ended: checks 1b, 2b, 3b).
- **TURN over TCP/TLS leaked, and `disable_non_proxied_udp` did not stop it.** Proven first: fixture `bad-turn.html` (`turn:host?transport=tcp`, `turns:`, and a `.localhost` name) against a raw TCP canary gave 50 connections before any fix. Fix: the reporter script that runs before any page script removes `RTCPeerConnection`, `webkitRTCPeerConnection`, `RTCDataChannel`, `RTCSessionDescription`, `RTCIceCandidate`, `RTCRtpSender/Receiver/Transceiver` from the page (non-configurable). The chat window's own `mediaDevices` is not touched. After: 0 TCP connections. Mutation by file backup (removal turned into `void k`): check 9 red with 41 TCP connections; restored, green.
- **A frame a drawing makes inside itself DID leak, and the page-level removal did not cover it.** Fixtures `e2e/realm-*.html` (each in its own chat, raw TCP canary): a script-made `iframe` with `srcdoc` that runs `RTCPeerConnection` with `turn`/`turns` servers gave 13 TCP connections with the user name sent (a script-made blank iframe, `webkitRTCPeerConnection` through one, `window.open('about:blank')` and a blob `Worker`/`SharedWorker` gave 0; I did not establish why the blank-iframe case is quiet, so it is only observed). `will-frame-navigate` does not see the srcdoc child (still 13 after a direct-child-only rule, which is kept as defence in depth). Fix at the Chromium/Electron level: the chat window sets `nodeIntegrationInSubFrames: true` and `desktop/preload.js` runs in every frame before any page script; in a sub-frame it only removes the WebRTC classes (`webFrame.executeJavaScript`) and exposes NO bridge (only the main frame gets `window.desktop`). After: all five realm fixtures 0, check 9 0 TCP. Mutation by file backup (`nodeIntegrationInSubFrames: false`): `11-realm-srcdoc` red with 13 TCP; restored, green. The page-level removal in the reporter script stays as a second layer.
- **Still unproven:** DNS is NOT claimed covered (`.localhost` names resolve without a lookup, so a lookup is not observable here). The voice tab (`getUserMedia`) was not exercised after the preload change in this PR's e2e; the preload removes only the peer-connection classes, not `navigator.mediaDevices`, in sub-frames only, so the chat page itself is untouched.
- **Wiring is testable.** `desktop/lock-down.js` exports `lockDownChatWindow(webContents, session, hooks)`: WebRTC policy, permission handlers (main frame only), window-open denial, `will-frame-navigate` guard, frame registry. `desktop/test/lock-down.test.js` uses fakes; removing any one of the six calls turns a test red (checked).
- **Collateral kills.** If another drawing's process was ended and this one then goes silent, it shows "Another drawing froze, so this one was stopped too." with a Redraw button instead of the permanent fallback.
- **Repair only for the live message.** A message that just streamed in is repaired at once; older messages show the fallback with Try again. Results are kept per page hash (not the 40 KB text), at most 200, oldest dropped.
- **Known and covered, not new work:** items 6 and 7 of the review are covered by the heartbeat watchdog (a page that stalls its frame) and the CSP (`connect-src 'none'`, `img-src data:`).

## Not in this slice

SVG-only block, a "Fix it" button, saving a drawing as a file, saving a repaired page into the message, a settings switch for the instruction, the Qwen eval numbers.
