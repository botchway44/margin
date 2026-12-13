# Browser panel bounds (C-322)

## Symptoms
1. The signed-in page (a native Electron view) is drawn about a third of the way into the window, over the chat text, and ends short of the right edge, while the panel's own header and body sit in the right place.
2. The side panel's divider cannot be dragged any more and the panel has no way to be maximized.

## The path that decides the rectangle
- Page: `LiveBrowser.svelte` measures `[data-testid=live-area]` with `getBoundingClientRect()` every animation frame (`follow` -> `place`), rounds it, and sends `dock {x,y,width,height}` over the bridge only when the box changed. Those numbers are CSS pixels.
- Controller: `act('dock')` in `desktop/browser/controller.js` stored the box and called `view.setBounds(dock)` unchanged. `setBounds` takes window (DIP) pixels, not CSS pixels. Nothing else ever re-applied it: no window event, no timer.
- The two units are equal only at zoom 1. The View menu has Zoom In / Zoom Out / Reset (`main.js`), so after Cmd -, a page measured at x = 1000 CSS px is really at 800 window px on a 0.8 zoom: wrong in the exact way in the screenshot (left of and narrower than the panel), with the panel header correct.

## Triggers checked (RED against the unfixed controller, same spec)
- Window sizes 1440 / 1024 / 768, resize, Cmd+B sidebar collapse, panel drag, fullscreen in and out, tab switch, close and reopen: already agreed within 1 px, because the page re-measures every frame.
- RED: page zoom 0.8 and 1.25, zoom plus resize, and a view whose bounds were changed behind the page's back (it never came back; nothing re-synced).
- 390: there is no side panel at that width, so there is no view to place (skipped, stated in the spec).
- Display scale change: cannot be simulated off screen. The same single sync function runs on `move` / `moved` / `resize` / `show` and every 400 ms, which is what a display change produces.

## Fix (controller)
One `dockBounds()` converts the stored CSS box to window pixels (times the chat page's zoom factor, clipped to the content size). One `syncDock()` applies it only when different. It is called from `dock`, and from a watch on the chat window (`resize`, `move`, `moved`, maximize, restore, fullscreen, show, `zoom-changed`, `did-finish-load`) plus an idle 400 ms timer while docked. Watch and timer stop on `undock` and `dispose`.

## Symptom 2: root causes
- A native view sits above the whole page and takes the mouse. When the pointer crosses it mid-drag, the page stops getting `pointermove` / `pointerup`, so the drag stalls or sticks. (With wrong bounds the view could also cover the divider itself.) Fix: while the divider is dragged the page steps aside (the same `covered` mechanism dialogs use) and comes back on release; `lostpointercapture` also ends a drag.
- The widest the panel may be is `window - 280 (sidebar) - 520 (chat minimum)`, so in a window of about 1100 px or less it was pinned at 320 px: "fixed to a specific width". The chat minimum is now 360. The limit was also read from `window.innerWidth` without tracking, so it did not follow a resized window; it now does.
- No maximize control existed. Added one header button (Fill the window / back to the width it had, 44 px at touch widths, not saved) and a double-click on the divider that resets to 440 px.

## Also
The "Signed-in sites" chip label now truncates inside its own box instead of being clipped by the row.

## Test
`desktop/test/browser-bounds.mjs`: asserts the native view's bounds equal the panel body's rect (times zoom) within 1.5 px after every trigger above, plus divider drags (wider and narrower) at 1440 / 1024 / 768, after a window resize and after reopening, the maximize button and the divider double-click. Unit: `ui/apps/chat/tests/unit/side-panel-width.test.ts`.
