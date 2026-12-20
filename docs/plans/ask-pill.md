# The Ask pill (C-372)

Owner: "this is what I meant when I asked you to do it. You have the tools, let's just make it presentable." Then: "easier, not complicated, with full rows at the top like you did" (the labelled rows go; the compact pill is the only control).

## What it is

One dark pill floating near the bottom of the surface being marked. No labelled button rows above any surface. In the live browser the native page cannot be drawn over, so the pill sits in one slim strip under the frozen page, centred.

Buttons in order: Select element, Area, Pen, Shapes (Line, Arrow, Rectangle, Ellipse, Step), Text note, Style (ink and width), More (Undo, Redo, Delete), Add to chat, Done. ONE row: the pill measures its dock and takes one of three steps (full, small, tiny). A text surface with no still shows Select and Area only.

## How it is built

- `utils/ask/ink.svelte.ts` (`AskInk`): tool, ink, width, marks with undo, picked mark; one per surface.
- `utils/annotate/model.ts`, `hit.ts`, `picture/geometry.ts`, `picture/flatten.ts`: the old Mark up code, extended with Line, Ellipse, Step and per-mark ink and width. Mark up itself is untouched (S7 removes it).
- `AskStage.svelte` draws and edits marks; `AskPill.svelte` and `AskPillButton.svelte` are the pill, menus and tips.
- Add to chat: `askAboutMarks` (pictures) and `askAboutPdfMarks` (PDF) make ONE card; the picture is cut with marks burned in, and the card keeps an outline of each mark (`ink-outline.ts`). Caps, comment outside the fence and `ask-parts.ts` unchanged.
- Tokens: `--ask-ink-1..6`, `--ask-pill-*`, `--ask-handle` in `semantic.css`, mirrored in `ASK_INK`.

## Tests

`ask-shapes.test.ts`, `ask-pill.svelte.test.ts`, `ask-pill-flatten.svelte.test.ts`, desktop `ask-pill.mjs` (1440, 1024, 768; 390 has no side panel).

## Not done

Steps 2 and 3 of the owner's order ship in the same PR. Mark up is not removed (S7).
