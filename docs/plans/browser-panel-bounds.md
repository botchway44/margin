# Browser panel bounds (C-322)

## Symptoms
1. The signed-in page (a native Electron view) is drawn a third of the way into the window, over the chat text, ending short of the right edge, while the panel header and body sit right.
2. The side panel's divider cannot be dragged and the panel cannot be maximized.

## The path that decides the rectangle
`LiveBrowser.svelte` measures `[data-testid=live-area]` every animation frame and sends `dock {x,y,width,height}` (CSS px) only when it changed. The controller's `act('dock')` called `view.setBounds(dock)` unchanged, but `setBounds` takes window (DIP) px, and nothing re-applied it. The units match only at zoom 1; after View > Zoom Out (0.8) a page at x = 1000 CSS px is really at 800 window px: left of and narrower than the panel.

## Triggers checked (RED against the unfixed controller)
Window sizes 1440/1024/768, resize, Cmd+B, panel drag, fullscreen, tab switch, close and reopen already agreed within 1 px (the page re-measures every frame). RED: page zoom 0.8 and 1.25, zoom plus resize, and a view whose bounds changed behind the page's back. 390 has no side panel (skipped, stated in the spec). A display scale change cannot be simulated off screen; the same sync runs on `move`/`moved`/`resize`/`show` and every 400 ms.

## Fix (controller)
`dockBounds()` converts the stored CSS box to window px (times the chat page's zoom, clipped to the content size); `syncDock()` applies it only when different. Called from `dock`, from a watch on the chat window (`resize`, `move`, `moved`, maximize, restore, fullscreen, show, `zoom-changed`, `did-finish-load`) and an idle 150 ms timer while docked; stopped on `undock` and `dispose`.

A stale or missing rectangle must never leave the page in the wrong place (C-373): the page sends its own window size (`vw`, `vh`) with the box. If it does not match the content size divided by zoom for over 150 ms, the page is HIDDEN until a matching rectangle arrives. The page repeats the rectangle every second (a timer; frames stop in a hidden window) and on `visibilitychange`, `focus`, `pageshow`; with no word for 5 s the desktop hides the page. A drag whose handle disappears no longer leaves the page stepped aside. `desktop/test/browser-bounds-sequences.mjs` compares the rectangle with the panel body for every sequence we could name.

## Symptom 2: root causes
- A native view takes the mouse; when the pointer crosses it mid-drag the page loses `pointermove`/`pointerup`. Fix: while the divider is dragged the page steps aside (`dragging`, with `stepped` in the live browser; dialogs still use `covered`) and returns on release; `lostpointercapture` ends a drag.
- The widest panel was `window - 280 (sidebar) - 520 (chat minimum)`, pinning it at 320 px in windows of ~1100 px or less. The chat minimum is now 360, and the limit tracks window resize.
- (C-384) Stepping aside left the panel blank for the drag. While the pointer rests on the divider the chat page takes `freezeFrame` ahead of time (display only, refreshed about once a second, dropped 2 s after the pointer leaves or the tab or address changes). After the pointer moves over 3 px, a picture in hand is shown and the page steps aside in the same tick; with none, the page steps aside at once and the picture shows when it arrives. The picture is decoded before shown; on release the page is placed again and the picture removed after the desktop answered and one frame drew. A press without a move shows nothing. `desktop/test/browser-divider-freeze.mjs` covers 1440/1024/768 (and the missing divider at 390). Not tested: a real-mouse fast rightward flick.
- No maximize control existed: added a header button (Fill the window / back, 44 px at touch widths, not saved) and a divider double-click that resets to 440 px.

## Also
The "Signed-in sites" chip label truncates inside its box.

## Test
`desktop/test/browser-bounds.mjs` asserts the view's bounds equal the panel body's rect (times zoom) within 1.5 px after every trigger above, plus divider drags, window resize, reopen, maximize and divider double-click, at 1440/1024/768. Unit: `side-panel-width.test.ts`.
