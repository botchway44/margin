// Chat PDF in the side panel (docs/plans/chat-pdf-in-panel.md): the panel holds a PDF doc per chat, the card says it came from an attachment, and the
// shared byte helper reads a waiting file or a stored copy and refuses an oversize one before decoding.
import { ASK_PDF } from '#lib/constants/ask-pdf.constants.ts';
import { appStorage } from '#lib/services/app-storage.ts';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import { attachmentPdfBytes, attachmentPdfKey, attachmentPdfSize, hasAttachmentPdf } from '#lib/utils/ask/attachment-pdf.ts';
import { pdfPictureItem } from '#lib/utils/ask/pdf.ts';
import { PdfTooBig } from '#lib/utils/ask/pdf-open.ts';
import { describe, expect, it } from 'vitest';

const pdfDoc = (chat: string) => ({ bytes: async () => new ArrayBuffer(4), chat, key: 'attachment:m1:0:4', kind: 'pdf' as const, name: 'report.pdf', size: 4 });

describe('a chat PDF opened in the panel', () => {
	// the page says which chat it shows (showingChat) before anything is opened in the panel
	it("belongs to its chat: chat A's PDF is not in chat B, and is back when A is shown again (in memory only)", () => {
		sidePanel.showingChat('chat-a');
		sidePanel.openDoc(pdfDoc('chat-a'));
		expect(sidePanel.doc).toMatchObject({ kind: 'pdf', name: 'report.pdf' });
		sidePanel.showingChat('chat-b');
		expect(sidePanel.doc).toBeNull();
		sidePanel.showingChat('chat-a');
		expect(sidePanel.doc).toMatchObject({ kind: 'pdf', name: 'report.pdf' });
		expect(appStorage.getItem('Margin.panelByChat') ?? '').not.toContain('report.pdf');
	});

	it('opened on the new-chat page, it goes by id to the chat the first message makes', () => {
		sidePanel.showingChat('__new_chat__');
		sidePanel.openDoc(pdfDoc('__new_chat__'));
		sidePanel.draftSending();
		sidePanel.draftBecame('chat-new');
		sidePanel.showingChat('chat-new');
		expect(sidePanel.doc).toMatchObject({ chat: 'chat-new', kind: 'pdf' });
		sidePanel.showingChat('chat-other');
		expect(sidePanel.doc).toBeNull();
	});
});

describe('a card made on a chat PDF', () => {
	const input = { box: { h: 0.2, w: 0.5, x: 0.1, y: 0.1 }, id: 'a', kind: 'area' as const, page: 2, picture: { height: 40, url: 'data:image/png;base64,AAAA', width: 30 }, quote: 'Total 1,240.00' };

	it('says it is an attachment in this chat, names the file, keeps the key as where and the page', () => {
		const item = pdfPictureItem({ ...input, source: { from: 'attachment', path: 'attachment:m1:0:4', title: 'report.pdf' } });

		expect(item.source).toMatchObject({ from: 'attachment', label: 'an attachment in this chat', title: 'report.pdf', where: 'attachment:m1:0:4' });
		expect(item.at.page).toBe(2);
	});

	it('a file in Margin stays as it was when no source kind is given', () => {
		const item = pdfPictureItem({ ...input, source: { path: 'work/report.pdf', title: 'report.pdf' } });

		expect(item.source).toMatchObject({ from: 'pdf', label: 'a file in Margin' });
	});
});

describe('the shared byte helper', () => {
	const base64 = btoa('%PDF-1.4\n');

	it('decodes a stored copy to the same bytes', async () => {
		const bytes = new Uint8Array(await attachmentPdfBytes({ base64 }));

		expect(String.fromCharCode(...bytes)).toBe('%PDF-1.4\n');
	});

	it('reads the waiting file when there is one', async () => {
		const file = new File(['%PDF-1.4'], 'a.pdf');

		expect((await attachmentPdfBytes({ file })).byteLength).toBe(8);
		expect(attachmentPdfSize({ file })).toBe(8);
	});

	it('sizes a stored copy without decoding it, and says when there is no file', () => {
		expect(attachmentPdfSize({ base64 })).toBe(9);
		expect(attachmentPdfSize({ base64, size: 77 })).toBe(77);
		expect(attachmentPdfSize({})).toBeUndefined();
		expect(hasAttachmentPdf({})).toBe(false);
		expect(hasAttachmentPdf({ base64 })).toBe(true);
	});

	it('refuses a listed size over the cap before decoding anything', async () => {
		await expect(attachmentPdfBytes({ base64: 'not base64 at all !!', size: ASK_PDF.MAX_BYTES + 1 })).rejects.toBeInstanceOf(PdfTooBig);
	});

	it('keys two attachments of one name apart', () => {
		expect(attachmentPdfKey('m1', 0, 10)).not.toBe(attachmentPdfKey('m1', 1, 10));
		expect(attachmentPdfKey('m1', undefined, 10)).toBe('attachment:m1:draft:10');
	});
});
