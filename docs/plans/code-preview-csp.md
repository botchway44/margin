# Code preview in the locked box (C-321)

The full-screen preview of an ` ```html ` block (`DialogCodePreview.svelte`) used to run the page in an iframe with `sandbox="allow-scripts"` and NO content policy: the page could reach the network, and in the desktop app a WebRTC connection. It now uses the same box as an interactive drawing ([interactive-explanations.md](interactive-explanations.md)).

## What is shared, and what is new

- ONE policy, ONE attribute, ONE frame factory: `cspFor(nonce)`, `SANDBOX_ATTR`, `createSandboxFrame` in `explain/sandbox.ts`. The dialog has no attribute, policy or `srcdoc` of its own (a unit test fails if it does).
- The same cleaning (`explain/sanitize.ts`): allowed elements only, no address except a data image, no `on*` attribute, scripts get the page's nonce, no `<meta>`, `<base>` or `<form>`.
- The same WebRTC removal (`WEBRTC_STRIP_JS`, run first in the page); the second fence is `desktop/preload.js` in every frame.
- New: `explain/preview.ts` (`buildPreviewSrcdoc`). A frame of `kind: 'preview'` is named `preview-<hex>`, which `desktop/explain-kill.js` does not record (no watchdog).

## The second policy (found by the security review of this PR)

`script-src 'nonce-X'` alone lets a script load from ANY address when its tag carries the nonce, and model scripts can read the nonce (`document.currentScript.nonce`). Proven in Electron 38.8.6: a script with the copied nonce and a remote `src`, `import(url)`, `modulepreload` and `preload as=script` all reached the HTTP canary. Fix: `policyMetas(nonce)` in `sandbox.ts` writes a SECOND meta right after the first, before anything from the model: `script-src 'unsafe-inline'`. Both are enforced: an inline script runs; a script with an address fails the second policy. Both builders use `policyMetas`; the same hole in the merged drawings of #642 is closed by the same change.

## What a preview needs, and what it gets

| Needs | Gets |
|---|---|
| Inline `<style>`, `style=""`, `class`, `id` on the body | Yes |
| Inline scripts | Yes, with the page's one-time nonce |
| Data images | Yes |
| Inline handlers (`onclick="go()"`) | Yes, rewritten (below) |
| Anything from the internet (script, style sheet, font, image, media, frame) | No. The address is removed; the dialog shows ONE line: "This preview can't load things from the internet." |
| Run-time network (`fetch`, XHR, WebSocket, beacon, form, frame) | No (`connect-src 'none'`, `frame-src 'none'`, `form-action 'none'`). The page reports the refusal (`securitypolicyviolation`, one-way `postMessage {kind:'blocked'}`) and the same line shows |
| WebRTC | No |

## The `on*` handlers: rewritten, not dropped

Under a nonce policy an inline `onclick` does not run, and a preview of dead buttons is a regression. So each handler becomes its own script (with the nonce) doing `addEventListener` on the same element (found by a `data-pv-h` number the cleaner gave it; a model-written number is dropped). `this` is the element, `event` the event, `false` cancels the default. `onload`/`onresize` on `<body>` listen on the window. The text cannot end our script (`</script` and `<!--` escaped), and a mistake in one handler does not stop the others. It is no more power than a script the model wrote. Handlers built as text at run time (`innerHTML = '<img onerror=...>'`) are refused by the policy and the one line is shown. The drawing box keeps dropping handlers.

## Tests

- Unit (`explain-preview.test.ts`, `explain-sandbox.test.ts`): both policies, the second right after the first, in both builders; a style cannot close its own element (cleaning repeats until stable); nonce rules; WebRTC strip first; every kind of internet address gives `blocked`; handler rewrite and escapes.
- E2E `desktop/test/code-preview-csp.mjs` (real Electron, production build, 1440/1024/768/390): a normal page works, the frame is exactly `allow-scripts`, no overflow, nav present, 44 px touch targets (close button now has a 44 px hit area), an internet page gets the one line. The attack page (every network, frame, navigation and WebRTC route, plus copied-nonce scripts) reaches the HTTP and raw TCP canary 0 times. Positive controls: the same page with no policy reaches the HTTP canary; a TURN page in a plain window reaches the TCP canary.
- Mutations by file backup, each RED then restored green: second policy removed (copied-nonce tries hit the canary); `cspFor` as `default-src *` (HTTP 7, TCP 8 hits); `desktop/preload.js` strip off (TCP 8), so the srcdoc-frame case is held by the preload and the rest by the policy.

## Other places the UI shows model HTML in a frame (audit, 2026-12)

- `explain/*` and `ExplainFrame.svelte`: the drawing box.
- `DialogCodePreview.svelte`: fixed here.
- `services/sandbox.service.ts` + `sandbox-harness.ts`: the code runner. `sandbox="allow-scripts"` with its own policy (`default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:`); the model's code runs in a blob worker (no network, no frames, no `RTCPeerConnection`). Checked and left as it is; it needs `unsafe-eval`. Not in the box factory on purpose.
- No other `<iframe>`, `srcdoc` or `sandbox=` in `src/`; markdown HTML goes through the sanitizer.

## Not done / unproven

- `explain-kill.js` cannot end the process of a stuck preview (follow-up).
- No endless-loop watchdog on the preview; a loop freezes its own frame, not the app (separate process), and closing the dialog removes it. Not proven when other frames share its process.
- DNS lookups are not claimed covered.
- The Markdown editor preview uses the same dialog; not separately run in the e2e.
