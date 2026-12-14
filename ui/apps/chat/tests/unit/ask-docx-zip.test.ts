// Opening a Word file safely (docs/plans/select-and-ask.md 3.7, S5): the file is a stranger's zip. Sizes are judged from what the zip DECLARES before anything is
// inflated, the work is capped even when the zip lies, and only the two parts the viewer needs are ever read (never macros, embedded objects, pictures).
import { docx, letter, p } from '../client/components/docx-fixture';
import { ASK_DOCX } from '#lib/constants/ask-docx.constants.ts';
import { readDocxParts } from '#lib/utils/docx/zip.ts';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

describe('a normal Word file', () => {
	it('gives the text of word/document.xml (and no other part)', () => {
		const found = readDocxParts(letter());

		expect(found.ok).toBe(true);

		if (found.ok) {
			expect(found.document).toContain('Rent: 1,240.00');
			expect(found.rels).toBe('');
		}
	});

	it('also gives the relationships part when it has one (read as text, never followed)', () => {
		const found = readDocxParts(docx(p('x'), { rels: '<Relationships/>' }));

		expect(found.ok && found.rels).toBe('<Relationships/>');
	});
});

describe('what is not a Word file', () => {
	it('says so for bytes that are not a zip, an empty file and a zip with no document', () => {
		for (const bytes of [
			strToU8('just some text'),
			new Uint8Array(0),
			zipSync({ 'a.txt': strToU8('x') })
		]) {
			expect(readDocxParts(bytes)).toEqual({ ok: false, reason: 'not-docx' });
		}
	});
});

describe('hostile files', () => {
	it('refuses a file over the size cap without looking inside', () => {
		expect(readDocxParts(new Uint8Array(ASK_DOCX.MAX_FILE_BYTES + 1))).toEqual({
			ok: false,
			reason: 'too-big'
		});
	});

	it('refuses a zip bomb from its DECLARED size: 60 MB of zeros in a few KB is never inflated', () => {
		const bomb = zipSync(
			{
				'[Content_Types].xml': strToU8('<Types/>'),
				'word/document.xml': new Uint8Array(60_000_000)
			},
			{ level: 9 }
		);

		expect(bomb.length).toBeLessThan(200_000);

		const started = performance.now();

		expect(readDocxParts(bomb)).toEqual({ ok: false, reason: 'too-big' });
		expect(performance.now() - started).toBeLessThan(500);
	});

	it('is not fooled by a header that lies small: the result never holds more than the size it declared, and the file is refused', () => {
		const bomb = zipSync({ 'word/document.xml': new Uint8Array(20_000_000) }, { level: 9 });
		const view = new DataView(bomb.buffer, bomb.byteOffset, bomb.byteLength);

		for (let i = 0; i + 4 < bomb.length; i++)
			if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 100, true);

		const found = readDocxParts(bomb);

		expect(found.ok).toBe(false);
	});

	it('refuses a zip with more entries than the cap', () => {
		const entries: Record<string, Uint8Array> = { 'word/document.xml': strToU8('<w:document/>') };

		for (let i = 0; i <= ASK_DOCX.MAX_ENTRIES; i++) entries[`junk/${i}.txt`] = new Uint8Array(0);

		expect(readDocxParts(zipSync(entries))).toEqual({ ok: false, reason: 'too-big' });
	});

	it('never reads a macro project or an embedded object, however big it says it is', () => {
		const found = readDocxParts(
			docx(p('x'), {
				extra: {
					'word/embeddings/oleObject1.bin': new Uint8Array(40_000_000),
					'word/media/image1.png': new Uint8Array(40_000_000),
					'word/vbaProject.bin': new Uint8Array(40_000_000)
				}
			})
		);

		expect(found.ok).toBe(true);
	});

	it('does not take a part whose name only ends like the one asked for', () => {
		const found = readDocxParts(
			zipSync({
				'evil/word/document.xml': strToU8('<w:document/>'),
				'word/document.xml.rels': strToU8('x')
			})
		);

		expect(found).toEqual({ ok: false, reason: 'not-docx' });
	});
});
