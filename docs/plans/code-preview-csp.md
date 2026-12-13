# Code preview in the locked box (C-321)

The full-screen preview of an ` ```html ` block (`DialogCodePreview.svelte`, opened by the eye button on a code block and in the markdown editor) used to run the page in an iframe with `sandbox="allow-scripts"` and NO content policy. The page could reach the network, and in the desktop app a WebRTC connection (no policy governs WebRTC). It now uses the same box as an interactive drawing ([interactive-explanations.md](interactive-explanations.md)).

## What is shared, and what is new

- ONE policy, ONE attribute, ONE frame factory: `cspFor(nonce)`, `SANDBOX_ATTR` and `createSandboxFrame` in `ui/apps/chat/src/lib/explain/sandbox.ts`. The dialog has no attribute, policy or `srcdoc` of its own (`tests/unit/explain-preview.test.ts` reads the file and fails if it does).
- The same cleaning (`explain/sanitize.ts`): only allowed elements, no address except a data image, no `on*` attribute, scripts get this page's nonce, no `<meta>`, no `<base>`, no `<form>`.
- The same WebRTC removal (`WEBRTC_STRIP_JS` in `explain/page-runtime.ts`, run first in the page). The second fence is `desktop/preload.js` in every frame.
- New: `explain/preview.ts` builds the page (`buildPreviewSrcdoc`). A frame made with `kind: 'preview'` gets the name `preview-<hex>`, which `desktop/explain-kill.js` does not record (a preview is not a drawing and has no watchdog).

## The second policy (found by the security review of this PR)

`script-src 'nonce-X'` alone lets a script load from ANY address when its tag carries the nonce, and the model's own scripts can read the nonce (`document.currentScript.nonce`). Proven in Electron 38.8.6 by the reviewer: a script element with the copied nonce and a remote `src`, `import(url)`, `<link rel=modulepreload nonce=...>` and `<link rel=preload as=script nonce=...>` reached the HTTP canary. Fix: `policyMetas(nonce)` in `sandbox.ts` writes a SECOND meta right after the first, before anything from the model: `script-src 'unsafe-inline'`. The browser enforces both. An inline script runs (it carries the nonce AND is inline); a script with an address fails the second policy, which lists no addresses. The first policy still refuses `javascript:` frames and inline handlers. Both builders (`buildSrcdoc` for drawings and `buildPreviewSrcdoc`) use `policyMetas`; the same hole was in the merged drawings of #642 and is closed by the same change.

## What a preview needs, and what it gets

| Needs | Gets |
|---|---|
| Its own inline `<style>`, `style=""`, `class`, `id` on the body | Yes (the body's own attributes are kept) |
| Its own inline scripts | Yes, with the page's one-time nonce |
| Data images (`data:image/png...`) | Yes |
| Inline handlers (`onclick="go()"`) | Yes, rewritten (see below) |
| A script, style sheet, font, image, media or frame from the internet | No. The address is removed, and the dialog shows ONE line: "This preview can't load things from the internet." |
| A call to the network at run time (`fetch`, `XHR`, `WebSocket`, beacon, form, frame) | No (`connect-src 'none'`, `frame-src 'none'`, `form-action 'none'`). The page reports the refusal (`securitypolicyviolation`, one-way `postMessage {kind:'blocked'}`) and the same line is shown |
| WebRTC | No |

## The `on*` handlers: rewritten, not dropped

Under a nonce policy an inline `onclick="..."` does not run. A preview full of dead buttons is a regression, so each handler is turned into its own script (with the page's nonce) that does `addEventListener` on the same element (found by a `data-pv-h` number the cleaner gave it; a number the model wrote is dropped). The text of the handler is the same code as before: `this` is the element, `event` is the event, a `false` answer cancels the default action. The wrapper's own variables are named `__pvEl` and `__pvR` so a handler that uses a global called `e` or `r` is not disturbed. `onload` and `onresize` on `<body>` listen on the window (that is where those events fire); other `<body on...>` handlers stay on the body. The text cannot end our script (`</script` and `<!--` are escaped), and each handler is a separate script, so a mistake in one does not stop the others. It is no more power than a script the model wrote itself: the policy still applies to it. Handlers built at run time as text (`innerHTML = '<img onerror=...>'`) are refused by the policy; the page reports it and the one line is shown. The drawing box keeps dropping handlers (its instruction tells the model to use `addEventListener`).

## Tests

- Unit `tests/unit/explain-preview.test.ts` (and `explain-sandbox.test.ts`): both policies present and the second right after the first, in both builders; a style cannot close its own element (`</@import;style>` joins into `</style>` after cleaning: cleaning now repeats until stable and writes `<` as `\3c ` in style text); handler wrapper names; exact policy and where it sits, nonce on every script and only on scripts, fresh nonce per page, one `http-equiv`, WebRTC strip first, kept style/body/images, every kind of internet address gives `blocked` and is gone from the page, handler rewrite and its escapes.
- E2E `desktop/test/code-preview-csp.mjs` (real Electron, throwaway stack, production build, 1440/1024/768/390): a normal page works (own script, body style, `onclick`, `onmouseover`), the frame is exactly `allow-scripts`, the policy is in the page, no overflow, nav present, 44 px touch targets (the close button was 32 px; it now has a 44 px hit area), a page that asks for the internet gets the one line. The attack page (fetch, XHR, WebSocket, beacon, image, script, style sheet, form, frame, `window.open`, top navigation, a handler made as text, `RTCPeerConnection` directly, in a `javascript:` frame and in a `srcdoc` frame that copies the nonce) reaches the HTTP and the raw TCP canary 0 times. Positive controls in the same run: the same page with no policy reaches the HTTP canary, a TURN page in a plain window reaches the TCP canary.
- The attack page also makes scripts with the COPIED nonce: remote `src`, `type=module`, `import(url)`, `modulepreload`, `preload as=script`, all aimed at the HTTP canary; the drawing fixture `bad-nonce-copy.html` does the same through `explain-html.mjs` and `explain-kill.mjs`.
- Mutation by file backup (second policy removed: the nonce-copy tries reach the HTTP canary, e2e red; restored, green). Earlier mutations: `cspFor` replaced by `default-src *`: e2e red (12: HTTP 7 hits, TCP 8 hits; 3 and 6 at every width). `desktop/preload.js` strip switched off: e2e red (12: TCP 8, HTTP 0), so the srcdoc-frame case is held by the preload and the rest by the policy. Both restored: green.

## Other places the UI shows model HTML in a frame (audit, 2026-12)

`grep -rn "srcdoc\|sandbox=" ui/apps/chat/src`:

- `explain/*` and `ExplainFrame.svelte`: the drawing box (the model of this plan).
- `DialogCodePreview.svelte`: fixed here.
- `services/sandbox.service.ts` + `sandbox-harness.ts`: the code runner. Its frame is `sandbox="allow-scripts"` with its own policy (`default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:`). The page is OUR harness, and the model's code runs inside a blob worker (the policy is inherited: no network, no frames, and `RTCPeerConnection` does not exist in a worker). The only script that can make a frame is the harness, which does not. Checked and left as it is; it needs `unsafe-eval` for its worker. Not in the box factory on purpose (different job, no page).
- No other `<iframe>`, `srcdoc` or `sandbox=` in `src/`; markdown HTML goes through the sanitizer (`tests/client/markdown-content-sanitize.svelte.test.ts` covers `<iframe srcdoc>`).

## Not done / unproven

- A preview frame is named `preview-<hex>`, so `desktop/explain-kill.js` cannot end the process of a stuck preview (follow-up, not fixed here).
- The preview frame has no endless-loop watchdog (a drawing has one). A preview that loops freezes its own frame, not the app (separate process, as measured for plain sandboxed frames), and closing the dialog removes it. Not proven for a page that loops while other frames share its process.
- DNS lookups are not claimed covered (as in the drawing plan).
- Markdown editor preview uses the same dialog; it was not separately run in the e2e (same component).
