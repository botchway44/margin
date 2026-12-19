# The Ask pill (C-372)

Owner: "this is what I meant when I asked you to do it. You have the tools, let's just make it presentable." Then: "easier, not complicated, with full rows at the top like you did" (the labelled rows go; the compact pill is the only control).

## What it is

One dark pill, floating near the bottom of the surface being marked. No row of labelled buttons above any surface (not the Ask row, the Select / Area / Draw row, or the "a still picture" caption). In the live browser the native page cannot be drawn over, so the pill is in one slim strip under the frozen page, centred.

Buttons, in order: Select element, Area, Pen, Shapes (Line, Arrow, Rectangle, Ellipse, Step), Text note, Style (ink and width), More (Undo, Redo, Delete), Add to chat, Done. It is ONE row: the pill measures its dock and takes one of three steps (full, small, tiny). A text surface with no still yet shows Select and Area only.

## How it is built

- `utils/ask/ink.svelte.ts` (`AskInk`): the tool, ink, width, the marks with an undo history, the picked mark. One per surface.
- `utils/ask/marks.ts` (was `utils/annotate/model.ts`), `picture/geometry.ts`, `picture/flatten.ts`: the marks code, extended with Line, Ellipse and Step, an ink and a width on every mark; the burn-in draws each in its ink. The old Mark up was removed in C-343 S7 (`hit.ts` went with it: nothing hit-tests marks).
- `AskStage.svelte`: draws and edits the marks (drag a shape, click a Step or Text, pick and move with Select, eight handles to resize).
- `AskPill.svelte`, `AskPillButton.svelte`: the pill, its three menus and tips.
- Add to chat: `askAboutMarks` (pictures) and `askAboutPdfMarks` (PDF) make ONE card; the picture is cut with the marks burned in (`cutPicture` `marks`), the card keeps an outline of each mark as strokes (`utils/ask/ink-outline.ts`) so the page can show where it was. Caps, the comment outside the fence and `ask-parts.ts` are unchanged.
- Tokens: `--ask-ink-1..6`, `--ask-pill-*`, `--ask-handle` in `semantic.css`; the same six inks in `ASK_INK`.

## Tests

`tests/unit/ask-shapes.test.ts`, `tests/client/ask-pill.svelte.test.ts`, `tests/client/ask-pill-flatten.svelte.test.ts`, desktop `ask-pill.mjs` (1440 / 1024 / 768; 390 has no side panel).

## Not done

- Step 2 and 3 of the owner's order are in the same PR (everything above ships together).
- (Mark up was removed in C-343 S7.)
