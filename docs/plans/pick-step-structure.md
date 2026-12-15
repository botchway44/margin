# Plan: Pick sections, Alt-click takes the surrounding block (C-383)

Owner, 2026-12-14: "the computer's suggestions are based on the html structure of the page making it easier to go through". Board C-383 (issue 777), NOT CRITICAL: mouse picking already works. Owner decision on PR #795: build the cheaper version, Alt-click, not arrow keys. Builds on [pick-on-live-page](pick-on-live-page.md) (S4b).

## Facts on `main` (72fa6c46)

- A hover or click finds ONE block: `blockAtPoint` → `blockOf` climbs at most 12 levels to the first element with a kind and stops at `STOP_TAGS` (body, html, main, nav, header, footer, form, table, thead/tbody/tfoot, ul, ol, dl) (`browser/pick_layer.js:27-31, 494-538, 634-657`). A whole list or table cannot be picked; today it takes Shift-clicking every item.
- **Alt is already used:** Alt-click on a table cell takes that one cell (`pick_layer.js:503`). The owner dropped it (below).
- Hover: `st.hover(x, y, alt)` (`pick_layer.js:1049-1076`); click: `st.click(x, y, shift, alt)` (`pick_layer.js:1143-1215`); commands at `pick_layer.js:760-770`.
- The browser process takes the mouse and Escape and tracks Shift and Alt from real key events (`desktop/browser/ask.js:246-311`). The words then go through `pickNext` (`ask.js:457-536`): password probe, two-capture pixel check per text run (`desktop/browser/pixels.js verifyParts`), caps. `pickCommit` probes again (`ask.js:539`). Allowed kinds: `PICK_KINDS` (`ask.js:185`).

## Decisions (owner, 2026-12-15)

- Build Alt-click, not arrow keys or a measure chip (PR #795).
- DROP the single table-cell pick: a plain click still takes the row; Alt-click takes the whole table or card.

## Design

**1. What Alt-click takes.** Start from the block a plain click would take, then climb from its first element to the nearest surrounding:
- `list`: ul, ol, dl
- `table`: table (the whole table, header rows included)
- `card`: article, section, `[role=article]`

If nothing qualifies, Alt-click takes the plain block (the tag shows its plain name). Shift+Alt-click adds the surrounding block to the pending pick, as Shift-click does today.

**2. Stop rules (the climb gives up and falls back to the plain block):** it reaches body, html, main, form, nav, header or footer; 12 levels above the plain block; the candidate's box is as big as the window in both directions; its text is over 4,000 characters (`WORD_CAP`, counted with the 5,000-node cap; a length only, never sent); it holds a password, card-number (`autocomplete^=cc-`) or one-time-code field (`querySelector`, belt and braces: the page-wide probe already refuses the mode and runs again at every pick and at commit). A separate `ALT_STOP` set holds these; `STOP_TAGS` for the plain climb is unchanged.

**3. Same path as a normal click.** The surrounding block is a normal `{kind, els}`: its words are its descendants' visible text runs, each kept only if it shows text-like ink in both captures; the probes and caps (4,000 characters, 20 blocks, 3,000 boxes, unchecked runs dropped and said) are unchanged. A block with no ink of its own is fine (its runs are its children's). If every run drops, the existing "covered" note shows.

**4. The modifier is read from trusted input only.** Alt comes from the `held.alt` that `pickInput` tracks from `before-input-event` in the browser process (`ask.js:247-298`, cleared on blur), passed as `alt` in the `hover`/`click` command. The page never supplies it: its own key events, `dispatchEvent` or `getModifierState` are never read, and the layer has no listeners. Known limit (as today for Alt-cell): when focus is in Margin's bar, the page's `before-input-event` does not fire, so Alt is not seen; the builder also feeds Alt from the chat window's `before-input-event` while picking.

**5. The hover tag.** With or without Alt, a small chip at the outline's top-left, outside it (inside at the top edge), 11 px, ask-mark colour, `pointer-events:none`, in the existing closed shadow root. Words from a fixed map of the element type only: `p`, `li`, `h2` (h1–h6), `row`, `list`, `table`, `card`, `image`, `link`, `label`. Never page text, a class, an id or an attribute. Display only: not in the pick, the card or the model's message. The bar hint becomes "Click a block to pick it. Alt-click takes its list, table or card. Esc stops."

**6. What the page cannot see.** Alt and the mouse are taken in the browser process; the chip is in the closed shadow root; the DOM, focus and `elementsFromPoint` are unchanged. The page already can tell pick mode is on (SECURITY.md); it learns nothing new.

## Not doing

- Arrow keys to step up and down (owner chose Alt-click; arrows would clash with page scrolling and the bar's caret).
- A measure chip.
- Picking one table cell (today's Alt-click on a td). Removed, with everything that mentions it:
  - `browser/pick_layer.js:503` (the `cell` case of `kindOfElement`; `blockOf`'s `alt` option goes)
  - `desktop/browser/ask.js:185` (`cell` out of `PICK_KINDS`: nothing makes one any more)
  - `desktop/test/pick-dom.mjs:59` ("alt picks one cell" becomes "alt from a td takes the table")
  - `docs/ASK.md:74` ("Alt-click on a table cell picks that cell alone" becomes the new Alt-click sentence)
  - `docs/plans/pick-on-live-page.md:11, 16` (a one-line note that C-383 replaced the cell pick; the old text stays as history)

## Risk: HIGH, Opus review

It changes which elements a pick can take on a hostile page. Review points: no Alt climb passes an `ALT_STOP`, a password-like field, the window or the caps; Alt only from browser-process input; the tag text never comes from the page; the pixel check and probes run on the wider block exactly as on a plain one.

## Build (one builder slice)

Files:
- `browser/pick_layer.js`: `ALT_STOP` next to `STOP_TAGS` (:31); `surroundingOf(block)` pure helper after `blockOf` (:538), exported in `H` (:659); `blockAtPoint` (:634) calls it when `alt`; remove the cell case (:503); chip in the hover code (:871-875, :1049-1076). The file is 1,314 lines: keep the addition small.
- `desktop/browser/ask.js`: `PICK_KINDS` (:185) gains `list` and `table` and loses `cell` (`card` exists); Alt also from the chat window while picking (:246-311).
- `AskPickBar.svelte` (hint text, :57); `docs/ASK.md:74`; `docs/plans/pick-on-live-page.md:11, 16`; `docs/SECURITY.md` pick section (:117-130); `docs/BROWSER-AND-COMPUTER.md`.

RED tests first:
- Unit, `desktop/test/pick-dom.mjs`: Alt from an li gives the ul, from a td the table, from a p in an article the card; falls back at main, form, nav, 12 levels, a window-sized box, a 4,000+ character list, a list holding a password, `cc-number` or `one-time-code` field; the chip word comes from the map only (`<p class="x" data-tag="EVIL">` shows `p`).
- `desktop/test/ask-pick.test.js` (fake layer): `list` and `table` pass `PICK_KINDS`; an Alt pick still runs the probe and the pixel check; Alt without a real key event is never set.
- Existing `pick-dom.mjs`, `ask-pick.test.js`, `ask-pick.mjs` stay green (only `pick-dom.mjs:59` changes, as listed under Not doing).
- ONE e2e, `desktop/test/ask-pick-alt.mjs`: Alt held (real input), hover a list item, the outline is the list and the chip says `list`; click; the card's words are the whole list and none of its hidden items; the page's own key and mouse counters stay 0. 1440, 1024, 768.

