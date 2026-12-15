# Plan: a visible agent cursor in the live browser (C-387)

Owner, 2026-12-14, asked whether the agent has a cursor that moves when it clicks. It does not. Computer control moves the real macOS pointer, but the `browser_*` tools show nothing: the model picks a numbered element from a snapshot, `script(wc, 'rect', ref)` returns its centre, and `click()` (`desktop/browser/controller.js:668`) sends a synthetic mouseMove/Down/Up to the page. The person sees the page change with no sign of where the agent acted.

## Facts on `main` (72fa6c46)

- The click path is `act('click')` → `script(wc,'rect',ref)` → `click(wc,x,y,check)` (`controller.js:992-997`, `668-677`). `type` focuses by ref (`:999-1012`), and `scroll` runs `window.scrollBy` (`:1027`).
- C-389 (`feature/browser-full-control`, not merged yet) moves these steps into `tabStep()` and adds `hover()`, double-click and right-click. **This work starts after C-389 merges** and hooks into the `click()`/`hover()` helpers, not the dispatch, so the two never touch the same lines.
- The ask layer is an isolated-world closed shadow root (`ask.js:49`, SECURITY.md "Where it runs"). The page can still see its host node, its bounds and the changed `elementsFromPoint` answers, and the page's own `capturePage` paints it.
- S9b (`floating-ask-input.md`, decision 3) plans a Margin-owned `WebContentsView` overlay that is added last to `host()`, and it notes that views do not pass the pointer through transparent pixels.

## Decisions

**1. How it is drawn: its own tiny native view, never in the page.** `desktop/browser/cursor.html` is a static page with no preload, no IPC, no node, `sandbox`, and the CSP `default-src 'none'; style-src 'unsafe-inline'`. It goes in a `WebContentsView` that the controller owns and adds last to `host()`.
- Its bounds are **tight**: 56×56 at rest, around the arrow and the ring, so it never blocks the person's pointer anywhere else.
- Main drives it with `cursor.webContents.executeJavaScript('draw(' + numbers + ')')`. Only finite, clamped numbers go in, so no page text ever reaches it.
- **Why not the shadow layer first?** The page could detect it and restyle or remove it. It would also show up in the model's own `capturePage` screenshots and in the pixel read, which breaks two invariants. The cursor takes no input, so this view is much simpler than S9b's.
- **It does not wait for S9b.** S9b later reuses this view's attach and z-order code (`overlays.js`, one owner for both views).

**2. Motion (contained).**
- **Glide:** the 56 px box moves by `setBounds` at about 60 fps, from the last point to the target centre. Duration = clamp(90 + 0.12 × distance px, 90, 180) ms, with ease-out.
- **Click:** a ring at the target fades out over 250 ms (a ripple), plus a 2 px highlight ring about the element's rect, clipped to the box.
- **Hover:** the glide only. **Type:** a caret ring on the field.
- **After an action:** the cursor stays 1.5 s after the last action, then fades out.
- **Reduced motion** (`systemPreferences.getAnimationSettings().prefersReducedMotion`): it jumps instead of gliding, keeps the ring with no ripple, and adds 0 ms.

**3. Timing: never more than 180 ms extra per action.** Only the glide is awaited, and it is awaited **before** `live()` and `check()`. The input event is still sent synchronously right after `check()`, so no new gap opens between the site check and the click. The ripple runs after the click and is never awaited. If the cursor view is missing, failed or too slow, the action goes on with no cursor (the glide is cut at 180 ms, so the cap holds).

**4. Where it is never shown.**
- **Hidden (stage) tabs** (`addTab({hidden})`, `:516`): no view is made, and the cost is zero.
- **The person takes over** (`setPaused(true)`, `:1090`): it is hidden at once.
- **The page view is off screen:** `frozen` (Mark up), `staleHidden` (#772), undocked, the panel closed, a tab switch, navigation, or the host window minimized or hidden. It is also hidden while pick mode is on, because the person's own pointer is in use.
- **Z-order:** page < cursor < S9b ask popover. It is re-added after every `placeActiveInner` (`:415`).

**5. Toggle: "Show the agent's pointer", on by default.** One desktop pref (`browser-cursor.json`, `cursor-pref.js`) and ONE place to change it, a row in `SettingsChatToolsTab.svelte` (owner, 2026-12-14: not also in the Browser menu). It is read in main for every action, so turning it off hides the cursor at once.

**6. Coordinates.** Window px = page CSS px × `wc.getZoomFactor()` + the page view's bounds (`dockBounds()` `:297`, or `layout()` in the browser's own window). The result is clamped inside the page view's bounds, and a target that is off the viewport is not drawn. The pure math goes in `desktop/browser/cursor-path.js`: `toWindow(rect, zoom, bounds)`, `glideMs(dist, reduced)` and `frames(from, to, ms)`.

## Tests (RED first)

- **Unit** `desktop/test/cursor-path.test.js` covers zoom 0.8, 1 and 1.5, clamping on all four edges, an off-viewport target (not drawn), the glide cap (180 ms), and reduced motion (0 ms, one frame).
- **Unit** `desktop/test/cursor.test.js` (fake views) checks these:
  - no view is made for a hidden tab;
  - it hides on pause, freeze, stale, tab switch and toggle off;
  - it is re-added on top after re-dock;
  - the glide is awaited before `check()`;
  - a failed view never fails the action.
- **One real-Electron e2e** `desktop/test/agent-cursor.mjs` runs at 1440, 1024 and 768 in the side panel, and at 390 in the browser's own window, because there is no panel at that width. It asserts state through the person-side `cursorState` action ({attached, bounds, visible}):
  - after `browser_click`, the cursor's centre is within 2 px of the target rect's centre;
  - with the toggle off, no cursor view is a child of `host()`;
  - a hostile page sees nothing: `MutationObserver` records, the element count and `elementsFromPoint` at the target are the same as with no cursor;
  - the model's `browser_screenshot` PNG is byte-identical with the toggle on and off;
  - a hidden-tab run never creates a view.
- **Mutation:** draw the cursor in the page's world → the hostile-page check goes red. Await the glide after `check()` → the unit test goes red.

## Risk and slices

**Risk: MEDIUM overall.** It is a new native view above a stranger's page, but it takes no input and receives only numbers. **The HIGH part** is the hook in `click()`/`hover()`: the glide must sit before `live()`/`check()` and must never delay the input after them. That part gets one short Opus review.
- **Slice 1, desktop:** `cursor-path.js`, `cursor.html`, `cursor.js` (the view, glide and hide rules), the hooks in `controller.js` (`click` `:668`, C-389's `hover`, `type` `:999`, `setPaused` `:1090`, `showTab` `:583`, `placeActiveInner` `:415`, `syncDock` `:311`, `freezeFrame` `:794`, `state` `:251`, `dispose` `:1121`), the tests, and a paragraph in `docs/BROWSER-AND-COMPUTER.md` plus one sentence in `docs/SECURITY.md`.
- **Slice 2, UI:** the pref, the menu checkbox and the Settings row, plus a client test that the row writes the pref. It is small and can follow slice 1 with the same builder.
