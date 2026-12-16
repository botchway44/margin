# Plan: ask next to the selection, not at the bottom (S9). S9a built (#785). S9b (the overlay on the live page) built in C-397 slice 2: see browser-top-bar.md "Built" (it uses TWO tight views, a toolbar and a comment box, instead of one)

Owner, 2026-12-14, with three screenshots: "when I select show something like this [a small white pill beside the selection: icon, 'Ask for changes', a shortcut chip] or [after pressing it, a small dark popover right under the selection: one line 'Tell Claude what to change' and a check] instead of putting it at the bottom like this [today's full-width black pick bar under the live page]. I don't like that experience please."

This replaces the bottom **bar** of [ask-look](ask-look.md) S8b and the strip bar of [pick-on-live-page](pick-on-live-page.md) decision 3. Marks, bubbles, cards, Send and `ask-parts.ts` do not change. Paths: `UI/` = `ui/apps/chat/src/lib/`.

## Facts on `main` (73210014)

- The side panel already has a pill above selected words: `SelectionBar mode="ask"` (`UI/components/app/selection/SelectionBar.svelte`, mounted once in `SidePanel.svelte:87`). It is placed above the selection and flips below it. Pressing it adds the card at once, and then the card's popover opens **in the chat** (`askStore.justAdded`, `ChatFormAskList.svelte:40`).
- ⇧⌘A is `ask-selection`. ⇧⌘X is **Close tab** (`constants/shortcut-registry.ts:52,64`), so the owner's reference chip cannot be copied.
- The live page is a native `WebContentsView` docked to the panel by `syncDock()` (`desktop/browser/controller.js:297-340`). That code scales the box by the chat's zoom and hides the view when its box is stale (#772). The toolbar is already a separate Margin-owned view with its own preload, and IPC is accepted only from it (`bar-preload.js`, `isBar`, `main.js:722`).
- The pick layer takes clicks and Escape in the browser process (`before-mouse-event`/`before-input-event`). Other keys still reach the page. A pending pick is `pickNext → {type:'pending', id, kind, preview}` (`desktop/browser/ask.js:457-522`), but it carries **no box** yet. `AskPickBar.svelte` is the full-width strip.

## Decisions

**1. The floating pill, on every DOM surface.** **Recommendation:** restyle `SelectionBar`'s ask mode as image 1: a solid white `matte-float` pill (rounded-full, 36 px tall, 44 px at touch widths) holding a chat icon, **Ask about this** and a `⇧⌘A` key chip.
- **Where it goes:** 8 px below the **end** of the selection (the last line's rect, left edge at the end x minus 24 px). It flips above the first line when the space below the panel's content box is too small, and it is clamped 8 px inside that box (the panel, not the window).
- **Following and hiding:** it is re-placed in one rAF on scroll of the nearest scroller, on resize and on zoom. It hides when the selection collapses, leaves its one `[data-ask-part]`, or scrolls out of the content box.
- The pure math goes in `UI/utils/ask/float-place.ts`: `place(anchor, size, frame, prefer) → {x, y, side}`, shared with decision 2.
- **Surfaces:** text, markdown, code, logs, run steps, PDF words and Word use the text-selection path. Pictures, stills and PDF Area or Draw have no pill (finishing a box is already the "ask"), so the popover opens under the box at once. Live browser: decision 3.
- **Keyboard:** ⇧⌘A or Enter (the line cursor path) acts like pressing the pill. The pill is not in the Tab order, because the key reaches it.

**2. The floating comment popover.** **Recommendation:** `UI/components/app/ask/AskFloatInput.svelte`, mounted once in `SidePanel` beside the pill. It is a solid dark inverse surface (the tooltip's surface: `bg-primary`, faint rim), 360 px or narrower, and sits under the selection, placed by `float-place.ts`. It contains three things:
- Line 1: a small kind chip ("words", "heading", "area") and the first ~80 characters of what will be sent, truncated. The person sees what goes **before** they add it.
- Line 2: one field with the placeholder **"Tell the model what to change"** and a round ✓ at its right. Margin's model is not Claude, so the owner's wording is not copied; flag this to him.
- Nothing else: no remove, no picture, no mic.
- **Pressing the pill** stores a *pending* selection: its mark is drawn with S8a's `AskMarks` and the popover opens with focus in the field. **Enter or ✓** adds the card through `addAskItem({…, comment})`, which may be empty. The popover closes and focus returns to the document. It **never sends**: Send in the chat stays the only call to the model.
- **Esc:** with text typed, the first Esc clears it. With nothing typed, Esc drops the pending selection.
- **The same comment, editable in both places:** a bubble press reopens the popover on that card, and the card's detail in the chat edits the same `comment` through `askStore.setComment`. Only one editor is open at a time. The auto-opening chat popover (`justAdded`) is removed, because two editors at once is cramming.
- **Mic:** skip it. Dictation needs S8b's one-`VoiceRecorder` refactor, which is not cheap. It can come in a later slice.

**3. The live browser: a Margin overlay view.** **Recommendation:** a second small `WebContentsView` that the controller owns. It loads `desktop/browser/ask-overlay.html` with **its own** `ask-overlay-preload.js`, using the same settings as the toolbar: `contextIsolation`, `sandbox` and no node. It is added to the same host window as the active page (`host()`), always last, so it is on top: `addChildView` re-adds a child at the top. Keys typed in it go to **its** webContents, never to the page's renderer, so page capture listeners cannot see them.
- **The pill on the page:** in pick mode a click on a block is already the "ask", so the popover opens directly. For **Selected words** (⇧⌘A or the right-click item), the popover opens under the page selection's rect. No pill is drawn in the page.
- **Placement:** `pickNext` gains the pending pick's bounding rect, and a new `moved` event re-sends it per rAF on scroll or resize from the layer, in page CSS px.
- Main converts that rect: page CSS px × the page's `getZoomFactor()` + the page view's bounds (already in window px through `dockBounds()`). The result is clamped inside the page view's bounds, flipped above when there is no room below, and given exact popover size × the chat's zoom (the overlay's own zoom is set to the chat's).
- The overlay's bounds are the **popover's box, tight**. Electron views do not let the pointer through transparent pixels, so there must be no transparent margin.
- **Hide the overlay** on any of these:
  - tab switch, navigation (`mark`/`changed`), pick dropped or added, pick mode ended;
  - the rect leaving the viewport, or the page view becoming `staleHidden` (#772);
  - undock, panel closed, frozen still opened, window closed.
- **Windows:** one overlay per controller. It moves with the page to the separate browser window or the chat window. The hidden "stage" browser never gets one.
- **Focus:** when shown, `overlay.webContents.focus()`. On Esc, Enter or hide, focus goes back to the chat window's webContents, onto the Ask menu button. VoiceOver reads it as a separate document labelled "Comment on picked section".
- **Devtools:** closed and not openable in packaged builds.
- **Capture:** the pixel read captures the **page's** webContents only, so the overlay is never judged as page text. A user's own screenshot of the screen does include it, which is fine.
- **IPC:** `ask-overlay:submit {id, text}` and `ask-overlay:cancel {id}` are accepted only when `event.sender === overlay.webContents` (the `isBar` pattern). `text` must be a string of 1,000 characters or fewer, and `id` must equal the pending id main holds. Main forwards `{id, comment}` to the chat page's existing browser-event channel, and `LiveBrowser.svelte` runs `commitPick` and then `setComment`. Nothing is ever sent to the page's webContents.
- **Fragile points:** z-order after re-attaching the page (fix: re-add the overlay after every `placeActiveInner`); a stale box during a fast scroll (hide while the rect is older than 2 frames); two zooms multiplied wrong (e2e at 0.8 and 1.5).
- **Fallback if it proves unsafe:** a compact popover in the strip under the page, left-aligned to the pick's x and 360 px wide (not full width). A child `BrowserWindow` is **not** a fallback: it brings multi-monitor, Spaces and focus-stealing bugs.

**4. Remove the bottom bars.** `AskPickBar.svelte` is deleted. The strip keeps the Ask menu button and, while picking, a small "Picking · Stop" chip (Esc still stops). The frozen still's dark Area/Draw pill (#770) stays as is. It is a toolbar, not a comment field. S8b's `AskBar` is not built.

**5. Security invariants.**
- A comment is typed only in Margin-owned UI: the DOM popover, the card detail or the overlay view.
- It is written only by `addAskItem`/`setComment` from those input events.
- It travels outside the fence on its own `My comment on [n]:` line.
- The page never receives it, and no comment is read from a selection, the page or a layer event.
- `ask-parts.ts` stays byte-identical to `main`. `docs/SECURITY.md` gets one sentence on the overlay.

**6. Tests (RED first, real numbers in each PR).**
- **Unit** `float-place.test.ts` covers below, flip above, clamping on all four edges, a selection ending at the panel's right edge, zoom 0.8 and 1.5, and a rect fully off-screen (hidden). `ask-overlay-ipc.test.js` covers a wrong sender, a wrong id, an over-long text, and a non-string.
- **Client** `ask-float-input.svelte.test.ts` checks these: pill → pending mark and popover with the preview; Enter adds with the typed comment only; Esc clears then drops; the bubble reopens on the same comment; editing in the card changes the popover's text.
- **Desktop e2e:** `ask-text.mjs`, `ask-pdf.mjs` and `ask-picture.mjs` are updated, and `ask-pick.mjs` gains these local fixtures:
  - a **hostile** page with `window.addEventListener('keydown', log, true)` plus `keypress`/`input`/`beforeinput` writes to `localStorage`. After the comment is typed in the overlay, the page's log is empty and the model's request has exactly one comment line, the typed one.
  - a page with a fixed element covering the pick rect;
  - a long page scrolled while the overlay shows (it follows or hides, never sits off the block);
  - chat zoom 0.8 and 1.5 (the overlay box sits within 2 px of the expected spot);
  - tab switch and navigation (hidden);
  - a pixel-read run with the overlay showing (its text is not in the page's quote).
- All UI e2e run at 1440, 1024 and 768 with no horizontal overflow and 44 px targets at 768. At 390 there is no panel, so none of this applies.
- **Mutation:** route the overlay's text to the page's webContents → the hostile e2e goes red. Take the comment from the selection → the client test goes red.

**7. Slicing.**
- **S9a, first, so he can use it soonest.** The pill restyle, `float-place.ts`, `AskFloatInput` on every DOM surface, Area or Draw opening it, removing the auto-opening popover, and docs. Risk: **MEDIUM**, because the comment path is unchanged and only its UI moves. One short Opus review of the comment invariant.
- **S9b, next.** The overlay view, the pick rect events, the IPC, and deleting `AskPickBar`. Risk: **HIGH**, because it involves a new native view and the person's keys next to a stranger's page. Opus review points:
  - the sender check and the id match;
  - no path from the overlay to the page's webContents;
  - z-order after re-dock;
  - hidden on every trigger in decision 3;
  - focus returns;
  - `ask-parts.ts` unchanged.
- One builder at a time: S9b starts after S9a merges, because it reuses the look and `float-place.ts` (ported to the overlay page).
- **Docs in the same PRs:** `docs/ASK.md` (the pill and the popover; the live page popover), `docs/SECURITY.md`, `docs/BROWSER-AND-COMPUTER.md` (S9b).
