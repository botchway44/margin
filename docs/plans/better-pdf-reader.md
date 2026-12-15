# A better PDF reader (C-11, issue 235): what it would take

**Verdict: do not build a Python PDF reader. Do a SMALLER VERSION in the UI (about a day), or skip.** The "no images" half of the board line is already built, and the "garbled" half comes from one join in our own code, not from pdf.js. A reader in the store would break its no-dependency rule, add a classic attack surface, and still not read scanned PDFs. Written 2026-12-14 for the owner to decide.

## How PDFs are read today

- **Chat attachment.** `ui/apps/chat/src/lib/utils/pdf-processing.ts`: `convertPDFToText` gives the words. With the **PDF as images** setting and a vision model, `convertPDFToImage` also sends one picture per page (108 dpi by default). It draws at most 50 pages, keeps each page under 36 MP, and keeps the pictures under a 200 MB budget (`convert-files-to-extra.ts`, sweep A #751). The setting is off until the person turns it on, and the app suggests it in a toast.
- **Side panel.** `PdfViewer.svelte` shows a page at a time with a text layer. Select, Area, Draw and "Ask about this page" send words plus a picture of that page or box (docs/ASK.md, select-and-ask S3). This works on scanned pages too, because Area and Draw cut from the page picture.
- **Downloads.** The page makes a text copy with pdf.js (`pdf-text-copy.ts`: a "Page N" heading per page, 200 pages and 2 MB at most) and the store saves it as `<name>.txt` (`store/src/chatstore/browser_files.py`). The model reads it with `read_file`.
- **Hardening.** Every place that opens a PDF uses `pdf-options.ts`: bytes only (no fetch), no `eval`, no XFA, no scripting, and caps on image and canvas size.
- **Store.** `store/pyproject.toml` has `dependencies = []`, so the store is pure Python stdlib. `.xlsx` and `.docx` text copies use only `zipfile` and XML.

## What is actually wrong

- **Garbled text.** I found no saved bad example (no test, no issue comment). The board line, added 2026-12-05, is the only evidence. The cause is clear in the code, though. Both `convertPDFToText` and `pdf-text-copy.ts` join every pdf.js text run with `\n` and ignore the run's position and its `hasEOL` flag. A line split into several runs becomes one fragment per line, and table cells and two-column pages lose their order. The attachment text also has no page markers.
- **No images.** Already fixed for attachments (the setting) and for the side panel (Ask). The one real gap is a model with no vision, which gets words only. A better reader cannot change that.
- **A PDF the model finds in a folder, not attached or downloaded.** `read_media` takes only images and audio, and `read_file` reads text only. Today the model cannot read such a file at all.

## What a Python reader would add, and what it would cost

| Option | Adds | Cost and risk |
|---|---|---|
| A. Pure-Python minimal text extractor in the store | Text without the UI | Weeks of work: xref and object streams, Flate, font encodings and ToUnicode CMaps. It would still be worse than pdf.js, it is a new parser of untrusted input written by us, and it reads no scans or images. |
| B. Desktop renders pages with its existing pdf.js/Chromium (a hidden window) | Text and pictures for files the model finds | No new dependency. Electron only (not the plain web UI). It needs a new IPC path with the same hardened options, a time limit and page caps. |
| C. Ship a helper (pdftotext or mutool) | Good text, fast | Poppler is GPL and MuPDF is AGPL, so the licence check in `scripts/ci/license-check.py` refuses both. It would also add per-platform binaries to the release. |
| D. Add a dependency (pypdf BSD, pdfminer.six MIT; PyMuPDF is AGPL) | Better text in Python | Breaks the no-dependency rule. Adds a row to THIRD_PARTY_NOTICES.md and the uv.lock check. pypdf and pdfminer have had denial-of-service CVEs (loops, decompression bombs). Still no pages as pictures and no OCR. |

None of these reads a scanned PDF. That needs OCR or a vision model, and the page pictures already give a vision model the scan.

**Security, for any option.** A PDF is untrusted. Any new reader needs a size cap (the 100 MB already used), caps on pages and decompressed bytes (bomb-style limits), a time limit per file run in its own process or worker, refusal of encrypted and broken files, and output fenced as data, like the download text copies are.

## Smallest version that gives most of the value (recommended if anything)

1. **Fix the join**, in one shared helper used by `convertPDFToText` and `pdf-text-copy.ts`. Put runs on the same line together using each run's `transform` y-position and `hasEOL`, sort each line by x, and add "Page N" markers to attachment text too.
2. **Tests:** a unit test in `tests/unit/` that feeds fake text runs (one split line, two columns, a small table) and checks the order. Add one fixture PDF if the licence allows.
3. **Optional:** turn PDF as images on by default when the model has vision. This is a one-line default plus the toast copy.

Files: `utils/pdf-processing.ts`, `utils/pdf-text-copy.ts`, a new `utils/pdf-text-lines.ts`, and its test. Risk is LOW: no store change, no new dependency, no licence change. Option B is the follow-up, and only if the owner wants the model to read PDFs it finds in a folder.
