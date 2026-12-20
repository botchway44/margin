# PDF text keeps its real lines (C-11, issue 235)

**Owner decision (PR #794): a small fix in the page, not a Python reader.** One builder slice, risk LOW. No store change, no new dependency, no licence change. Written 2026-12-14.

## The problem

Two places that turn a whole PDF into text put every pdf.js run on its own line, ignoring position: `convertPDFToText` in `utils/pdf-processing.ts` (chat attachments; also adds no page breaks) and `wordsOf` in `utils/pdf-text-copy.ts` (text copy of a downloaded PDF). Split lines come out broken; table rows and two-column pages lose order. The Ask path already does it right (`utils/ask/pdf-words.ts` `join`: sort by line then x). That code is reused, not rewritten.

## The change

1. **New shared helper `utils/pdf-lines.ts`:** `pageLines(items, size): string`, pure, no pdf.js object, no cap of its own.
   - Move `place` and the line `join` out of `pdf-words.ts`, which imports them and keeps its box filter and quote cap (behaviour unchanged).
   - Runs with baselines within about half a line height are one line, sorted by x. A gap wider than about two character widths becomes a tab (table cells stay apart).
   - **Two columns:** if most lines share a gap at the same x, read the left column first, then the right.
   - At most `ASK_PDF.MAX_TEXT_ITEMS` runs per page.
2. **`convertPDFToText`** reads each page with `pageLines` (page's `getViewport({ scale: 1 })` size) and writes a `Page N` line before each page, matching the text copy. Remove the loose `TextContent` type and an `any`.
3. **`pdfTextCopy`** uses `pageLines` instead of `wordsOf`; `PdfPageLike` gains `getViewport`. Caps (200 pages, 2 MB) and header unchanged.

## Tests (RED first)

- New `pdf-lines.test.ts` with made-up runs: one line split in three (incl. a space-only run) is one line; a 3x3 table keeps rows and tab-separated cells; two columns read left then right; empty page gives `''`; runs past the cap are not read.
- Existing tests stay green unchanged: `pdf-text-copy`, `ask-pdf` (unit and client), `ask-pdf-every-opener`. One added assertion: on `ask-report.pdf` a label and its amount share a line.
- Mutation: put back `join('\n')` and the new test goes RED. No e2e (no flow change).

## Separate decision, NOT included: "PDF as images" on by default

`settings.constants.ts` sets it `false`. Turning it on sends page pictures to vision models unasked, many tokens per page. Recommendation: leave off (the toast in `process-uploaded-files.ts` already offers it). One-line change if the owner decides.

## Not doing

- **A PDF reader in the Python store:** breaks the store's `dependencies = []` rule, adds a parser of untrusted files, still cannot read scans; helper tools are GPL or AGPL, which the licence check refuses.
- **Letting the model read a PDF it finds in a folder:** `read_media` and `read_file` take no PDFs. If wanted, use the desktop's pdf.js as its own board line.
