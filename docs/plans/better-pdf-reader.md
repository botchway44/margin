# PDF text keeps its real lines (C-11, issue 235)

**Owner decision (PR #794): a small fix in the page, not a Python reader.** One builder slice, risk LOW. There is no store change, no new dependency and no licence change. Written 2026-12-14.

## The problem

The two places that turn a whole PDF into text put every pdf.js text run on its own line. They ignore where the run sits on the page:

- `ui/apps/chat/src/lib/utils/pdf-processing.ts:75-79` (`convertPDFToText`, used for chat attachments: `process-uploaded-files.ts:103` and `convert-files-to-extra.ts:162,188,201`) does `textItems.join('\n')`. It also adds no page breaks.
- `ui/apps/chat/src/lib/utils/pdf-text-copy.ts:20-24` (`wordsOf`, the text copy of a downloaded PDF) does the same.

So a line that pdf.js splits into several runs comes out as broken pieces, and table rows and two-column pages lose their order. The Ask path already does this properly: `utils/ask/pdf-words.ts:54-71` (`join`) sorts the runs by line and then by x, and joins runs on one line without a break. That code is reused here, not written again.

## The change

1. **One shared helper, a new file `ui/apps/chat/src/lib/utils/pdf-lines.ts`**: `pageLines(items, size): string`. It is pure, takes no pdf.js object and has no cap.
   - Move `place` and the line `join` out of `utils/ask/pdf-words.ts:34-41,54-66`. `pdf-words.ts` then imports them and keeps its own box filter and its quote cap at lines 68-70, so its behaviour does not change.
   - Runs whose baselines are within about half a line height of each other are one line. Within a line, sort by x.
   - Where the gap between two runs on a line is wider than about two character widths, put a tab between them, so table cells stay apart.
   - **Two columns:** if most lines on a page have a gap at the same x, read the whole left column first, then the right one.
   - At most `ASK_PDF.MAX_TEXT_ITEMS` runs are read per page, the same cap the Ask path uses.
2. **`convertPDFToText`** (`pdf-processing.ts:58-88`) reads each page with `pageLines`, using that page's `getViewport({ scale: 1 })` size, and writes a `Page N` line before each page. This matches the format of the text copy. Remove the loose `TextContent` type at lines 13-15 and the `any` at line 70.
3. **`pdfTextCopy`** (`pdf-text-copy.ts:20-24,36`) uses `pageLines` in place of `wordsOf`. Its `PdfPageLike` type (line 11) gains `getViewport`. Its caps (200 pages, 2 MB) and the header stay as they are.

## Tests (write them RED first)

- **New `ui/apps/chat/tests/unit/pdf-lines.test.ts`**, using made-up runs with no fixture file:
  - one line split into three runs, including a run that is only a space, comes out as one line;
  - a 3x3 table keeps its rows in order and its cells apart (tab-separated);
  - a two-column page reads the whole left column, then the right one;
  - an empty page or a page of only spaces gives `''`;
  - runs past the cap are not read.
- **Existing tests stay green unchanged:**
  - `tests/unit/pdf-text-copy.test.ts`: page numbers, `Total 1,240.00`, no metadata, the 2 MB cap;
  - `tests/unit/ask-pdf.test.ts` and `tests/client/ask-pdf.svelte.test.ts`: the Ask words, which go through the moved code;
  - `tests/unit/ask-pdf-every-opener.test.ts`: the hardened options.
- **Add one assertion to `pdf-text-copy.test.ts`:** on the fixture `stories/fixtures/assets/ask-report.pdf`, a label and its amount sit on one line.
- **Mutation check:** put back `join('\n')` in `pageLines`; the new test must go RED.
- No e2e: no screen or flow changes.

## Separate decision, NOT included: "PDF as images" on by default

`settings.constants.ts:287` sets it to `false`. Turning it on would send page pictures to vision models without being asked, at a cost of many tokens per page. My recommendation is to leave it off. The toast at `process-uploaded-files.ts:117` already offers it. The owner can decide it on its own; it is a one-line change.

## Not doing

- **A PDF reader in the Python store.** It would break the store's `dependencies = []` rule, add a new parser of untrusted files, and still not read scans. The helper tools that could do it are GPL or AGPL, which the licence check refuses.
- **Letting the model read a PDF it finds in a folder.** `read_media` and `read_file` take no PDFs. If it is ever wanted, the way to do it is through the desktop's existing pdf.js, as its own board line.
