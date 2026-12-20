# Plan: a PDF attached in a chat opens in the side panel (C-353)

Board line C-353 (issue 699), deferred from S3 of [select-and-ask](select-and-ask.md) ("it needs its own viewer route, not a patch", 3.7 and the follow-up list). Maintainer, 2026-12-14: start it. Pictures already do this (S2): `sidePanel.openDoc` puts them in the Files tab. A PDF should do the same, through the same `PdfViewer` the Files tab uses, so words, Area, Draw and **Add to chat** work on it.

**Risk: MEDIUM.** Stranger bytes go into a viewer that is already hardened; no new IPC, no new prompt shape. One builder slice; no Opus review needed.

## What the person sees
- **Click target:** the PDF preview dialog (open a PDF chip in a message or in the box) gets **Open in side panel** in its top button row, left of Text and Pages, exactly like the picture preview (same `data-testid="open-in-side-panel"`, `min-h-11`, hidden where `deviceStore.isMobile`: no panel under 768). The dialog closes first (`chat-attachments-close`). The chip itself keeps opening the preview: one way in, the same as pictures.
- **The panel:** the Files tab shows the attachment in place of the list. Header: Back arrow, the file name, and "An attachment in this chat" (today's `AttachmentDocViewer` header). Body: `PdfViewer`, page 1, one page at a time, with its own page and zoom controls and the dark Ask pill. It never shows the Mark up button (C-343/S7 deletes Mark up; build nothing on it).
- **Cards:** source `from: 'attachment'`, label "an attachment in this chat", title the file name, `at.page` set. The card and the block say "report.pdf, page 2". **Show in panel** stays off for attachment cards (`AskCardDetail.svelte:37` already limits it to file/pdf/docx with a path).
- **Back:** returns to the Files list (`doc = null`). **Closing the panel** keeps the PDF only until the panel is opened again (today's `toggle` → `show('files', file)` clears `doc`, the same as pictures; per-chat restore is C-386's job). **Another chat:** `showingChat` lets it go, so chat A's PDF is never in chat B. Leaving the viewer closes the PDF and its pdf.js worker (the existing slot cleanup).

## Bytes and safety
- No data URL and no copy at open time. `PanelDoc` for a PDF holds `bytes: () => Promise<ArrayBuffer>`, read from the waiting `uploadedFile.file` or by decoding the stored `base64Data` (`ChatAttachmentsPreviewCurrentItemPdf.svelte:53-71`, moved to a shared helper `utils/ask/attachment-pdf.ts` so the preview and the panel read the same bytes), plus `size` (`DatabaseMessageExtraPdfFile.size`, else the decoded length) so `overByteCap` refuses over 100 MB before decoding.
- Opened only through `createRealPdfSlot` (the hardened options from sweep A, `utils/pdf-options.ts`): no script, no annotation layer, no fetch, 36 MP per page, the 20,000-run text-layer cap. The 50-page cap belongs to `convertPDFToImage` (sending pages as pictures) and is not touched: the viewer draws one page at a time.

## Per-chat ownership (keep compatible with C-386, docs/plans/per-chat-panel.md)
The PDF is a `PanelDoc` with `chat` set to the open chat's ask key, like pictures: `showingChat`, `draftSending`, `draftBecame` and `draftSettled` need no change. Add nothing global; if C-386 moves `doc` into a per-chat record, the PDF moves with it untouched. Whichever merges second rebases; neither changes the other's fields.

## Files to touch
- `ui/apps/chat/src/lib/stores/side-panel.svelte.ts:31-39` — `PanelDoc` becomes a union: today's `{kind:'image', url}` or `{kind:'pdf', bytes, size, key}`, both with `name` and `chat`. `openDoc` (133-136) unchanged.
- `.../side-panel/AttachmentDocViewer.svelte:27-31` — branch on `doc.kind`: picture as now; PDF → `PdfViewer` keyed on `doc.key`, `ask={{ from: 'attachment', name, path: doc.key, dpi, size }}`.
- `.../side-panel/PdfViewer.svelte:47-52` (prop gains `from?: 'pdf' | 'attachment'`, default `'pdf'`), `:88` (filter on that `from`), `:173` (pass it to the picture item), `:358` (`data-ask-from`). `markKey` gets an attachment key that never has marks; do not add new Mark up wiring.
- `ui/apps/chat/src/lib/utils/ask/pdf.ts:51-58, 89-90` — `PdfSource` gains `from`; `pdfPictureItem` uses `LABELS[from]`.
- `.../ChatAttachmentsPreviewCurrentItem/ChatAttachmentsPreviewCurrentItemPdf.svelte:53-71, 180-187` — the shared byte helper and the new button (the old Mark up button stays until S7 removes it).
- `doc.key`: `attachment:<message id or 'draft'>:<index>:<size>` so markers stay on the right file when two attachments share a name.
- Docs in the same PR: `docs/ASK.md:101` (the "not yet openable" line), `docs/plans/select-and-ask.md:359` (mark done).

## Accessibility
The button has visible words and an icon with `aria-hidden`. On open, focus moves to the viewer's Back button (`aria-label="Back to the files"`), so keyboard and screen-reader users land in the panel; Back returns focus to the Files list. 44 px targets at 768 and below. Page and zoom controls keep their existing labels.

## Tests (red first)
- Unit (`tests/unit/`): the store holds a PDF doc and `showingChat` drops it for another chat, `draftBecame` moves it to the new id; `pdfPictureItem` with `from: 'attachment'` gives the attachment label, the key as `where`, and the page; the selection parser reads `data-ask-from="attachment"` with `data-ask-page`; the byte helper decodes base64 and refuses by listed size over the cap.
- ONE real-Electron e2e, `desktop/test/ask-chat-pdf.mjs`, at 1440, 1024, 768 and 390. A tiny 2-page PDF is generated in the test (like `floodPdf` in `ask-pdf.mjs`), with known words on page 2; no real sites. Attach it in a chat, send, open the chip, press **Open in side panel**. Assert state: `attachment-viewer` present with the file name, `pdf-canvas` drawn, `pdf-text` has `data-ask-from="attachment"`; go to page 2, select the known words → one card whose detail says the attachment label and page 2; an Area makes a second card; open another chat → the viewer is gone; back in the first chat Back → `side-files`. At 390: no button, no panel. Every width: no horizontal overflow, the right nav, 44 px targets at 768 and 390.

## Open questions
1. Should an attachment card's **Show in panel** reopen the attachment at its page? (Recommend: later; it needs the card to keep a way back to the message.)
2. Should closing and reopening the panel keep the PDF? (Recommend: leave to C-386, which decides what each chat's panel remembers.)
