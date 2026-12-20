# Plan: a visible agent cursor in the live browser (C-387)

Owner, 2026-12-14, asked whether the agent has a cursor that moves when it clicks. It does not: `browser_*` tools click through a synthetic mouse event (`click()` in `desktop/browser/controller.js`) and the person sees the page change with no sign of where the agent acted.

## Facts on `main` (72fa6c46)

- Click path: `act('click')` → `script(wc,'rect',ref)` → `click(wc,x,y,check)`.
- C-389 (`feature/browser-full-control`, not merged) moves steps into `tabStep()` and adds `hover()`, double-click, right-click. **This work starts after C-389 merges** and hooks `click()`/`hover()`, not the dispatch.
- The ask layer is an isolated-world closed shadow root (`ask.js`, SECURITY.md "Where it runs"); the page's own `capturePage` paints it.
- S9b (`floating-ask-input.md`, decision 3) plans a Margin-owned `WebContentsView` overlay added last to `host()`; views do not pass the pointer through transparent pixels.

## Decisions

**1. Drawn in its own tiny native view, never in the page.** `desktop/browser/cursor.html`: static, no preload, no IPC, no node, `sandbox`, CSP `default-src 'none'; style-src 'unsafe-inline'`, in a controller-owned `WebContentsView` added last to `host()`.
- Bounds are tight (56x56 at rest) so it never blocks the person's pointer.
- Main drives it with `executeJavaScript('draw(' + numbers + ')')`, finite clamped numbers only, no page text.
- **Why not the shadow layer:** the page could detect and remove it, and it would show in the model's screenshots and pixel read. The cursor takes no input, so it is simpler than S9b's view.
- It does not wait for S9b; S9b later reuses its attach and z-order code (`overlays.js`).

**2. Motion (contained).** Glide by `setBounds` at ~60 fps, duration = clamp(90 + 0.12 x distance px, 90, 180) ms, ease-out. Click: a ring fades over 250 ms plus a 2 px highlight on the element. Hover: glide only. Type: caret ring. Stays 1.5 s after the last action, then fades. Reduced motion: jump, ring without ripple, 0 ms added.

**3. Never more than 180 ms extra per action.** Only the glide is awaited, **before** `live()` and `check()`. The input event is still sent synchronously right after `check()`, so no gap opens between the site check and the click. The ripple is never awaited. A missing, failed or slow cursor view never blocks the action.

**4. Never shown:** on hidden (stage) tabs (no view made); when the person takes over (`setPaused(true)`); when the page view is off screen (`frozen`, `staleHidden`, undocked, panel closed, tab switch, navigation, window minimized); while pick mode is on. Z-order: page < cursor < S9b ask popover, re-added after every `placeActiveInner`.

**5. Toggle "Show the agent's pointer", on by default.** One desktop pref (`browser-cursor.json`, `cursor-pref.js`), ONE place to change it: a row in `SettingsChatToolsTab.svelte` (owner, 2026-12-14: not also in the Browser menu). Read in main on every action.

**6. Coordinates.** Window px = page CSS px x `wc.getZoomFactor()` + page view bounds, clamped inside them; an off-viewport target is not drawn. Pure math in `desktop/browser/cursor-path.js`: `toWindow`, `glideMs`, `frames`.

## Tests (RED first)

- Unit `cursor-path.test.js` (zoom, clamping, off-viewport, 180 ms cap, reduced motion) and `cursor.test.js` (no view for hidden tab, hides on pause/freeze/stale/switch/toggle, re-added on top, glide awaited before `check()`, failed view never fails the action).
- One real-Electron e2e `desktop/test/agent-cursor.mjs` at 1440, 1024, 768 (side panel) and 390 (own window): cursor centre within 2 px of target; toggle off means no view; a hostile page sees nothing (same mutation records and `elementsFromPoint`); `browser_screenshot` PNG byte-identical on/off; hidden tab creates no view.
- Mutations: draw in the page's world goes red; await glide after `check()` goes red.

## Risk and slices

MEDIUM overall (new native view above a stranger's page, but numbers only). The HIGH part is the hook in `click()`/`hover()`: glide before `live()`/`check()`, never delaying input after. One short Opus review.
- **Slice 1, desktop:** `cursor-path.js`, `cursor.html`, `cursor.js`, hooks in `controller.js`, tests, a paragraph in `docs/BROWSER-AND-COMPUTER.md`, one sentence in `docs/SECURITY.md`.
- **Slice 2, UI:** the pref, menu checkbox and Settings row, plus a client test that the row writes the pref.
