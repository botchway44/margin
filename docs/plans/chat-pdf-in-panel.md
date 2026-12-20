# Plan: a PDF attached in a chat opens in the side panel (C-353)

Board line C-353 (issue 699), deferred from S3 of [select-and-ask](select-and-ask.md) ("it needs its own viewer route, not a patch", 3.7). Maintainer, 2026-12-14: start it. Pictures already do this (S2, `sidePanel.openDoc` puts them in Files); a PDF does the same through the Files tab's `PdfViewer`, so words, Area, Draw and **Add to chat** work.

**Risk: MEDIUM.** Stranger bytes into an already hardened viewer; no new IPC or prompt shape. One builder slice; no Opus review.

## What the person sees
- **Click target:** the PDF preview dialog gets **Open in side panel** left of Text and Pages, like the picture preview (`data-testid="open-in-side-panel"`, `min-h-11`, hidden on `deviceStore.isMobile`); the dialog closes first. The chip still opens the preview.
- **The panel:** Files tab shows the attachment in place of the list: Back arrow, file name, "An attachment in this chat" (`AttachmentDocViewer` header), `PdfViewer` at page 1 with its controls and the dark Ask pill. No Mark up button (C-343/S7 deletes it).
- **Cards:** `from: 'attachment'`, label "an attachment in this chat", title the file name, `at.page` set ("report.pdf, page 2"). **Show in panel** stays off for attachment cards.
- **Back** returns to the Files list. **Closing the panel** keeps the PDF only until reopened (as pictures; per-chat restore is C-386). **Another chat** lets it go (`showingChat`). Leaving closes the PDF and its pdf.js worker.

## Bytes and safety
No data URL, no copy at open. `PanelDoc` for a PDF holds `bytes: () => Promise<ArrayBuffer>` (from the waiting `uploadedFile.file` or decoded `base64Data`, in a shared helper `utils/ask/attachment-pdf.ts` used by preview and panel) plus `size`, so `overByteCap` refuses over 100 MB before decoding. Opened only through `createRealPdfSlot` (hardened options, `utils/pdf-options.ts`: no script, annotation layer or fetch, 36 MP per page, 20,000-run text cap). The 50-page cap belongs to `convertPDFToImage` and is untouched.

## Per-chat ownership (compatible with C-386, per-chat-panel.md)
A `PanelDoc` with `chat` set to the open chat's ask key, like pictures; `showingChat`, `draftSending`, `draftBecame`, `draftSettled` need no change. Nothing global; if C-386 moves `doc` per chat the PDF moves with it. Whichever merges second rebases.

## Files to touch
- `stores/side-panel.svelte.ts`: `PanelDoc` becomes a union `{kind:'image', url}` or `{kind:'pdf', bytes, size, key}`, both with `name`, `chat`. `openDoc` unchanged.
- `AttachmentDocViewer.svelte`: branch on `doc.kind`; PDF goes to `PdfViewer` keyed on `doc.key`, `ask={{ from: 'attachment', name, path: doc.key, dpi, size }}`.
- `PdfViewer.svelte`: prop `from?: 'pdf' | 'attachment'` (default `'pdf'`), filter, picture item and `data-ask-from` use it; attachment `markKey` never has marks (no new Mark up wiring).
- `utils/ask/pdf.ts`: `PdfSource` gains `from`; `pdfPictureItem` uses `LABELS[from]`.
- `ChatAttachmentsPreviewCurrentItemPdf.svelte`: shared byte helper and the new button (old Mark up button stays until S7).
- `doc.key` = `attachment:<message id or 'draft'>:<index>:<size>` so markers stay on the right file when names repeat.
- Docs same PR: `docs/ASK.md` ("not yet openable" line), `docs/plans/select-and-ask.md` (mark done).

## Accessibility
Button has visible words, icon `aria-hidden`. On open, focus goes to the viewer's Back (`aria-label="Back to the files"`); Back returns focus to the Files list. 44 px targets at 768 and below.

## Tests (red first)
- Unit: store holds a PDF doc, `showingChat` drops it for another chat, `draftBecame` moves it; `pdfPictureItem` with `from: 'attachment'` gives the label, key as `where`, page; selection parser reads `data-ask-from="attachment"` with `data-ask-page`; byte helper decodes base64 and refuses by listed size over the cap.
- ONE real-Electron e2e `desktop/test/ask-chat-pdf.mjs` at 1440/1024/768/390, with a generated 2-page PDF (known words on page 2; like `floodPdf`): attach, send, open the chip, **Open in side panel**; assert `attachment-viewer` with the name, `pdf-canvas` drawn, `pdf-text` has `data-ask-from="attachment"`; select known words on page 2 for one card (attachment label, page 2); an Area gives a second; another chat hides the viewer; back, Back shows `side-files`. At 390 no button, no panel. Every width: no overflow, right nav, 44 px targets at 768 and 390.

## Open questions
1. Should an attachment card's **Show in panel** reopen it at its page? Recommend later (the card needs a way back to the message).
2. Should closing and reopening the panel keep the PDF? Recommend leave to C-386.
