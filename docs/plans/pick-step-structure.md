# Plan: Pick sections, Alt-click takes the surrounding block (C-383)

Owner, 2026-12-14: "the computer's suggestions are based on the html structure of the page making it easier to go through". C-383 (issue 777), NOT CRITICAL: mouse picking already works. Owner decision on PR #795: build the cheaper version, Alt-click, not arrow keys. Builds on [pick-on-live-page](pick-on-live-page.md) (S4b).

## Facts on `main` (72fa6c46)
- A hover or click finds ONE block: `blockAtPoint` calls `blockOf`, which climbs at most 12 levels to the first element with a kind and stops at `STOP_TAGS` (body, html, main, nav, header, footer, form, table parts, ul, ol, dl) in `browser/pick_layer.js`. A whole list or table cannot be picked; today it takes Shift-clicking every item.
- **Alt is already used:** Alt-click on a table cell takes that cell. The owner dropped it (below).
- The browser process takes the mouse and Escape and tracks Shift and Alt from real key events (`desktop/browser/ask.js`). Words go through `pickNext`: password probe, two-capture pixel check per text run (`pixels.js verifyParts`), caps. `pickCommit` probes again. Allowed kinds: `PICK_KINDS`.

## Decisions (owner, 2026-12-15)
- Build Alt-click, not arrow keys or a measure chip (PR #795).
- DROP the single table-cell pick: a plain click still takes the row; Alt-click takes the whole table or card.

## Design
**1. What Alt-click takes.** Start from the block a plain click would take, then climb to the nearest surrounding `list` (ul, ol, dl), `table` (whole table incl. header rows) or `card` (article, section, `[role=article]`). If none qualifies, it takes the plain block. Shift+Alt-click adds it to the pending pick.

**2. Stop rules (climb gives up, falls back to the plain block):** reaches body, html, main, form, nav, header or footer; 12 levels above the plain block; candidate's box as big as the window both ways; text over 4,000 characters (`WORD_CAP`; a length only, never sent); it holds a password, card-number (`autocomplete^=cc-`) or one-time-code field (belt and braces; the page-wide probe already runs at every pick and at commit). A separate `ALT_STOP` set holds these; `STOP_TAGS` is unchanged.

**3. Same path as a normal click.** The surrounding block is a normal `{kind, els}`; its words are descendants' visible text runs, each kept only if it shows text-like ink in both captures; probes and caps (4,000 characters, 20 blocks, 3,000 boxes, unchecked runs dropped and said) unchanged. If every run drops, the existing "covered" note shows.

**4. The modifier is read from trusted input only.** Alt comes from `held.alt`, tracked from `before-input-event` in the browser process (cleared on blur) and passed as `alt` in `hover`/`click`. The page never supplies it. Known limit: when focus is in Margin's bar the page's event does not fire, so the builder also feeds Alt from the chat window's `before-input-event` while picking.

**5. The hover tag.** With or without Alt, a small chip (11 px, ask-mark colour, `pointer-events:none`) at the outline's top-left in the existing closed shadow root. Words from a fixed map of the element type only: `p`, `li`, `h2` (h1-h6), `row`, `list`, `table`, `card`, `image`, `link`, `label`. Never page text, class, id or attribute; display only, not in the pick or the model's message. Bar hint: "Click a block to pick it. Alt-click takes its list, table or card. Esc stops."

**6. What the page cannot see.** Alt and the mouse are taken in the browser process; the chip is in the closed shadow root; it learns nothing new (SECURITY.md already says it can tell pick mode is on).

## Not doing
- Arrow keys (clash with scrolling and the bar's caret); a measure chip.
- Picking one table cell. Removed everywhere it is mentioned: `pick_layer.js` `cell` case and `blockOf`'s `alt` option; `ask.js` `PICK_KINDS`; `pick-dom.mjs` ("alt picks one cell" becomes "alt from a td takes the table"); `docs/ASK.md`; a note in `pick-on-live-page.md` (old text stays as history).

## Risk: HIGH, Opus review
It changes which elements a pick can take on a hostile page. Review: no Alt climb passes an `ALT_STOP`, password-like field, the window or the caps; Alt only from browser-process input; tag text never from the page; pixel check and probes run on the wider block exactly as on a plain one.

## Build (one builder slice)
Files: `browser/pick_layer.js` (`ALT_STOP`, pure `surroundingOf(block)` exported in `H`, `blockAtPoint` calls it on `alt`, cell case removed, chip in hover code; the file is 1,314 lines, keep additions small); `desktop/browser/ask.js` (`PICK_KINDS` gains `list`, `table`, loses `cell`; Alt also from the chat window while picking); `AskPickBar.svelte` hint; `docs/ASK.md`, `pick-on-live-page.md`, `docs/SECURITY.md` pick section, `docs/BROWSER-AND-COMPUTER.md`.

RED tests first: unit in `desktop/test/pick-dom.mjs` (Alt from li gives ul, td gives table, p in article gives card; fallbacks at main, form, nav, 12 levels, window-sized box, 4,000+ characters, password/`cc-number`/`one-time-code`; chip word from the map only); `ask-pick.test.js` (`list`/`table` pass `PICK_KINDS`; Alt pick still runs probe and pixel check; Alt without a real key event is never set); existing pick specs stay green (only `pick-dom.mjs` cell line changes); ONE e2e `desktop/test/ask-pick-alt.mjs` at 1440/1024/768 (outline is the list, chip says `list`, card holds the whole list and no hidden items, the page's own key and mouse counters stay 0).
