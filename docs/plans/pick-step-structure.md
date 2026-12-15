# Plan: Pick sections, step up and down the structure (C-383)

Owner, 2026-12-14: "the computer's suggestions are based on the html structure of the page making it easier to go through". Board C-383 (issue 777), NOT CRITICAL: picking with the mouse already works. Builds on [pick-on-live-page](pick-on-live-page.md) (S4b).

## Facts on `main` (72fa6c46)

- Hover and click find ONE block: `blockAtPoint` → `blockOf` climbs at most 12 levels to the first element with a kind (p, li, h1–h6 + its section, tr, td with Alt, article/section, img, label, a plain box with its own words), and stops at `STOP_TAGS` (body, main, nav, header, footer, form, table, ul, ol, dl) (`browser/pick_layer.js:27-31, 494-538, 634-657`). There is no way to get the list or the card around a paragraph.
- The browser process takes the mouse and Escape (`before-mouse-event`, `before-input-event`, `preventDefault`) and sends `hover`/`click`/`escape` to the layer in world 7183 (`desktop/browser/ask.js:246-311`). Every other key goes to the page.
- A click's words go through `pickNext` (`ask.js:457-536`): password probe, then the two-capture pixel check per text run (`pixels.js verifyParts`); a run that shows no text-like ink is dropped. `pickCommit` probes again (`ask.js:539`). Allowed kinds: `PICK_KINDS` (`ask.js:185`).
- After a click the chat's `AskPickBar` field takes focus (`AskPickBar.svelte:31`), so keys then go to the chat page, not the live page. The floating overlay (S9) is planned, not built.

## Decisions

**1. What a step is.** Stepping moves the HOVER outline, before the click; the click takes what the outline shows. A pending pick is not re-stepped (Esc, then pick again).
- **Up (wider):** from the current block, climb to the nearest ancestor whose box is visibly bigger (a wrapper with the same box is skipped, so every step changes the outline). New kinds: `list` (ul/ol/dl) and `table`, added to `PICK_KINDS`; any other box is `section`.
- **Down (narrower):** go back along the path climbed. At the starting block, go to the child block under the pointer's last point (`blockOf` limited to descendants); none = no change.
- **Stop rule (Up does nothing, the tag says "widest"):** body, html, main, nav, header, footer, form; 12 levels above the starting block; a box as big as the window in both directions; more than 4,000 characters of text (`WORD_CAP`, counted with the node cap of 5,000); a block holding a password, card-number or one-time-code field (`querySelector`, belt and braces: the page-wide probe already refuses the mode and runs again at every pick).
- **Pixel check, unchanged:** a stepped block is picked exactly like a clicked one: its words are its descendants' text runs, each checked in both captures. A parent with no ink of its own is fine (its runs are its children's). If every run drops, the existing "covered" note shows. A big parent is limited by the caps that exist (4,000 characters, 20 blocks, 3,000 boxes; unchecked runs are dropped and the bar says so).
- The step state (`base`, `path`) lives in the layer and resets when the pointer moves to another base block.

**2. Keys.** Plain ArrowUp / ArrowDown (no modifier) step, only while pick mode is idle (no pending pick) and a hover outline exists. They come two ways: the page's `before-input-event` (`preventDefault`, so the page never sees them) and the chat page's keydown while picking (a new `pickStep` route, `controller.js:922-929`). Both call the layer's new `step` action. Arrows with any modifier, the wheel, Page Up/Down and Space still scroll the page; ⇧⌘A is untouched. **Enter** is not taken in the page (it would clash with the page's own Enter); the person clicks. **Esc** stays: drops the pending pick, then leaves.

**3. The hover tag.** A small chip at the outline's top-left corner, outside it (inside when at the top edge), 11 px, the ask-mark colour, `pointer-events:none`, in the closed shadow root. Words from a fixed map of the TAG only: `p`, `li`, `h2`, `row`, `cell`, `list`, `table`, `card`, `image`, `link`, `section`, `widest`. Never page text, a class, an id or an attribute. Display only: not in the pick, the card or the model's message.

**4. Measure chip.** Not built (see open question 1).

**5. a11y.** The bar's idle hint becomes "Click a block to pick it. ↑ wider, ↓ narrower. Esc stops." On a step the layer says `{type:'step', tag}`; `pickNext` returns it (tag checked against the fixed map); the bar shows "Now: list" in an `aria-live="polite"` span.

**6. What the page cannot see.** The arrow keys never reach it (`preventDefault` in the browser process, or they are typed in the chat page). The chip is drawn in the closed shadow root of the existing layer; focus, `elementsFromPoint` and the DOM are unchanged. The page already can tell pick mode is on (SECURITY.md); it learns nothing new.

## Risk: HIGH

It changes which elements a pick can take, on a hostile page. The safety rules do not change (pixel check, probes, caps, trusted input), but the reviewer checks: no step lands above a stop tag, a password-like field or the caps; the tag text is never page-derived; arrows are only taken while idle.

## Build (one builder slice)

Files: `browser/pick_layer.js` (`stepFrom(base, path, dir)` pure helper exported in `H`; `st.step`; `st.click` takes the stepped block when the click is inside its box; chip in `draw`/`hover`; the file is 1,314 lines, so keep the helper small), `desktop/browser/ask.js` (`PICK_KINDS` +list/table/section; arrows in `pickInput`; `pickStep`; `step` event), `desktop/browser/controller.js:922` (route), `AskPickBar.svelte` (hint, live tag), `LiveBrowser.svelte` (keydown while idle), `docs/SECURITY.md` (pick section: steps and stop rule), `docs/BROWSER-AND-COMPUTER.md`.

RED tests first:
- Unit, `desktop/test/pick-dom.mjs`: up from p reaches the list, then the section; wrappers with the same box skipped; stops at main, form, a 4,000+ character block, a window-sized box, 12 levels, a block with a password field; down retraces; chip words come from the map only (a page `<p class="x" data-tag="EVIL">` shows `p`).
- `desktop/test/ask-pick.test.js` (fake layer): arrows taken only while idle; a modified arrow passes; a step tag outside the map is dropped; a stepped pick still runs the probe and the pixel check.
- Existing `pick-dom.mjs`, `ask-pick.test.js`, `ask-pick.mjs` stay green.
- ONE e2e, `desktop/test/ask-pick-step.mjs`: hover a list item, ArrowUp twice, the outline grows to the list then the card, click, the card's words are the whole list and nothing hidden; the page's own keydown counter stays 0. 1440, 1024, 768; 390 asserts there is no panel (as `ask-pick.mjs` does).

## Open questions

1. Measure chip: skip it, or show "320 × 48" next to the tag? **Skip**: it does not help asking about the words.
2. Re-step a pending pick (Alt+↑/↓ in the bar field), or only the hover? **Only the hover**: plain arrows in a text field are the caret's.
3. Lists and tables as pick targets, or keep them as stops? **Allow them**: without them Up from a list item has nowhere useful to go.
