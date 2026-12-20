# Plan: pick text and sections on the live page (S4b)

> **Changed 2026-12-16 (owner decision):** a page with a password box is no longer refused (see [select-and-ask.md](select-and-ask.md) and [SECURITY.md](../SECURITY.md)); the pick layer never reads a field's value. The password probe, refusal and lock line below are history. Each pick's bubble now sits next to its own element (`bubbleSpot` in `browser/pick_layer.js`), not at the window's right edge.

Owner, 2026-12-14, with a screenshot of the Browser tab's Area mode: "WHY IS SELECTING USING A STILL IMAGE, NOT TEXT AND THE HTML COMPONENTS AND SECTIONS". He wants what [ask-look](ask-look.md) shows: real text and blocks picked **on the live page**, dashed blue outline and light fill, a round bubble, and a "Describe a change or ask a question…" bar.

Today (S4, [ASK.md](../ASK.md) "The live browser"): **Selected words** reads the page selection; **An area** and **This whole page** freeze the page into a picture, because Margin's UI cannot draw over the native page view. Fix: the page draws the marks from a script Margin injects in its isolated world (`ASK_WORLD` 7183, `desktop/browser/ask.js`), which the page cannot see or replace.

## Decisions

**1. Pick mode.** The Ask menu gets a first row, **Pick sections**. It injects a pick layer through `executeJavaScriptInIsolatedWorld(7183)`: one host in a **closed shadow root**, `popover="manual"` + `showPopover()` (top layer), key styles inline `!important`. While picking, the layer takes the pointer, so page scripts never get the clicks. Under the pointer it finds the element with `elementsFromPoint` (skipping its own host) and climbs to the nearest **block**: paragraph, list item, heading (a click takes its section up to the next heading of that level or higher), table row (Alt-click: one cell), card (`article`/`section`/`li`/`[role=article]`), figure or image, form field label (never its value). The wheel passes to the scrollable ancestor. Hover draws a dashed outline; a click toggles the block into the **pending pick** (Shift-click adds blocks). **Escape** drops the pending pick; a second leaves pick mode. Leaving, navigating or closing the tab removes the layer. The look uses ask-look tokens (1.5 px dashed, 2 px padding, small radius, 28 px numbered bubble) passed in as values. Events return through a page-unreadable channel: the main process calls the isolated world for `next()`, which resolves on the next trusted (`event.isTrusted`) pick, bubble press or exit. No preload, no `postMessage`, nothing on `window`.

**2. What a pick records.** Per block: `kind`; `text` = **visible** words only (skip `script/style/template/noscript`, `display:none`, `visibility:hidden`, `aria-hidden`, zero-size or clipped sr-only boxes, off-scroll-area, input/textarea/select and `contenteditable` values); an image gives `alt`; a link gives text plus **host** only; the **heading path** ("under: Experience > Wasabi", nearest preceding h1-h6, walk capped at 5,000 nodes); a **locator** (CSS path from the nearest id, 12 levels max, plus FNV-1a hash of the text). Never HTML source, attributes, scripts, hidden text, password or card fields. The card is an ordinary `AskItem`: quote = the blocks' words, `where` = "paragraph · under: ...", title and address from the **tab** (`tabIdentity`), never the page. Caps in `ask-parts.ts` unchanged (20 cards, 4,000 a quote, 24,000 total). The page can forge DOM text; that is quoted data, never a comment (decision 3). (The "refuse on a password page" rule is superseded, see the note above.)

**3. The comment bar.** Typing inside the page is **not safe**: the page's capture listeners on `window`/`document` run before any isolated-world listener, so keys cannot be hidden; a compromised renderer sees everything. **The bar is Margin's own:** the ask-look `AskBar` in the panel **strip directly under the live page**, opening when a pick is pending or a bubble is pressed; Enter adds the card (comment may be empty). The page area shortens once when pick mode opens. The in-page layer never draws a text field. *Placement superseded by [floating-ask-input](floating-ask-input.md) decision 3: the field moves into a Margin-owned overlay view over the pick, still never typed in the page.*

**4. What stays.** **Selected words** unchanged. **An area of the page** stays a still picture, for Area and Draw only. **This whole page** becomes a text card of the page's visible blocks with headings, cut at the quote cap and saying so.

**5. Re-renders, scroll, frames.** A pick is kept as locator + words. The layer re-measures marked blocks on scroll, resize and `ResizeObserver` (one `requestAnimationFrame`); a `MutationObserver` watches only picked blocks. A gone block or changed text hash dims its mark and its card says "the page changed since you picked this"; the card keeps the words as picked. On navigation layer and marks go; cards stay. **Top document only:** an iframe shows a grey outline "Can't pick inside an embedded frame"; open shadow roots are entered, closed ones are one opaque block.

**6. Risks, accepted and handled.**
- The page can tell pick mode is on (top-layer node, `elementsFromPoint`, missing clicks): accepted, documented in SECURITY.md.
- The page removes or hides the host or opens its own top-layer popover: the layer re-shows on `MutationObserver`/`toggle`; after 3 removals in 10 s pick mode ends with "This page keeps removing the picker".
- `stopImmediatePropagation` games: the pointer goes to the layer first.
- Clickjacking: the hover outline shows what a click takes; the card shows the words before Send.
- Huge DOMs: hover is `elementsFromPoint` plus a 12-level climb; heavy work (heading path, text walk capped at 4,000 characters) only on click; fixture 200,000 nodes, hover under 16 ms.

## Build (one builder slice, S4b; HIGH: page isolation)
First: pick mode with hover, click, marks, bubbles, cards (comment through the strip bar). Then follow-scroll/"page changed", then the whole-page text card. Files: `browser/pick_layer.js` (new), `desktop/browser/ask.js` (`pickStart/pickNext/pickStop`), `controller.js` routes, `AskBrowserMenu.svelte` row, the panel strip hosting `AskBar`.

Tests: unit on block detection, visible-text extraction, heading path, locator round-trip; e2e `desktop/test/ask-pick.mjs` with hostile local fixtures (page text forging a comment and fence line; a layer-removing page; `* { pointer-events: none }`; an iframe; 200,000 nodes; a re-rendering SPA) at 1440/1024/768; mutation: card comment from the layer's event turns e2e red.

Opus review points: the comment never comes from the page process; `isTrusted` on every layer event; nothing hidden or a field value reaches a quote; title and address from the tab; the layer unreachable from world 0.

Docs in the same PR: `docs/ASK.md`, `docs/BROWSER-AND-COMPUTER.md`, `docs/SECURITY.md`, and a note in [select-and-ask](select-and-ask.md) 3.8 that S4b supersedes "nothing can be drawn over a native view" for marks.

## Built (S4b, as merged)
Deviations found while building:
- **The mouse does not go through the page at all.** A page's own `window` capture listeners run before anything in the layer. The desktop takes every mouse event and Escape in the browser process (`before-mouse-event`, `before-input-event`, `preventDefault`); the layer is `pointer-events: none` and only draws and answers `hover`, `click`, `escape`. Wheel and other keys stay the page's; Shift and Alt come from key events.
- Bubbles are drawn by the layer and pressed through the same click path (28 px, 8 px miss margin). The pick's id is the card's id; cards are numbered by place in the chat's list.
- **Not built:** nothing from "Build first" or the follow-ups is left out. Keys other than Escape reach the page. `ask-parts.ts` unchanged: the model's header for a page card says "a web page" and its heading path; "the page changed" is a UI-only note. The card's place is `at.heading`; block kind shows in the bar while the pick waits, not on the card.
