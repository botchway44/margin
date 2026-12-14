// Review of #739: a zip that lies must cost almost nothing. The part is inflated in small pieces and given up on the moment it passes the size the zip
// declared, the checks read the very entry that is inflated (a second entry of one name, a zip64 locator and another compression method are refused), and the
// time is asserted: a bomb that took 2 s to 2 minutes before must now answer in well under a second.
import { crc32, documentXml, p, zipRaw } from '../client/components/docx-fixture';
import { readDocxParts } from '#lib/utils/docx/zip.ts';
import { deflateSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';

const zeros = (n: number) => new Uint8Array(n);
const honest = strToU8(documentXml(p('honest')));
const entry = (name: string, raw: Uint8Array) => ({
	crc: crc32(raw),
	name,
	size: raw.length,
	stored: deflateSync(raw, { level: 9 })
});

/** how long a call takes, in ms */
function took(run: () => unknown): number {
	const t = performance.now();

	run();

	return performance.now() - t;
}

describe('a zip that lies small about its size', () => {
	// the declared size is 150 and its CRC is the CRC of 150 zero bytes, so the CRC "matches"; the data is millions of zeros
	for (const mb of [0.5, 4, 9.5]) {
		it(`is refused fast whatever it holds (${mb} MB of zeros behind a declared 150 bytes)`, () => {
			const real = zeros(Math.round(mb * 1_000_000));
			const lie = {
				crc: crc32(zeros(150)),
				name: 'word/document.xml',
				size: 150,
				stored: deflateSync(real, { level: 9 })
			};
			const bytes = zipRaw([lie]);

			let result: ReturnType<typeof readDocxParts> | undefined;

			const ms = took(() => (result = readDocxParts(bytes)));

			expect(result?.ok).toBe(false);
			expect(ms).toBeLessThan(300);
		});
	}

	it('is refused when it declares more than it holds, or the size is right and the CRC is not', () => {
		const e = entry('word/document.xml', honest);

		expect(readDocxParts(zipRaw([{ ...e, size: e.size + 5 }])).ok).toBe(false);
		expect(readDocxParts(zipRaw([{ ...e, crc: e.crc ^ 1 }])).ok).toBe(false);
		expect(readDocxParts(zipRaw([e])).ok).toBe(true);
	});
});

describe('the directory fflate reads is the one that was checked', () => {
	it('refuses two entries of the same name: a small honest one cannot hide a bomb', () => {
		const bomb = {
			crc: crc32(zeros(1)),
			name: 'word/document.xml',
			size: 1,
			stored: deflateSync(zeros(2_000_000), { level: 9 })
		};
		const bytes = zipRaw([entry('word/document.xml', honest), bomb]);

		let result: ReturnType<typeof readDocxParts> | undefined;

		const ms = took(() => (result = readDocxParts(bytes)));

		expect(result?.ok).toBe(false);
		expect(ms).toBeLessThan(300);
	});

	it('refuses two relationship parts of one name too', () => {
		const rels = entry('word/_rels/document.xml.rels', strToU8('<Relationships/>'));

		expect(readDocxParts(zipRaw([entry('word/document.xml', honest), rels, rels])).ok).toBe(false);
	});

	it('refuses a zip64 locator, which makes fflate read a different directory', () => {
		expect(
			readDocxParts(zipRaw([entry('word/document.xml', honest)], { zip64Locator: true }))
		).toMatchObject({ ok: false });
		expect(readDocxParts(zipRaw([entry('word/document.xml', honest)])).ok).toBe(true);
	});

	it('refuses a compression method that is neither stored nor deflate', () => {
		expect(readDocxParts(zipRaw([{ ...entry('word/document.xml', honest), method: 9 }])).ok).toBe(
			false
		);
	});

	it('reads a stored (not deflated) part', () => {
		const found = readDocxParts(
			zipRaw([
				{
					crc: crc32(honest),
					method: 0,
					name: 'word/document.xml',
					size: honest.length,
					stored: honest
				}
			])
		);

		expect(found.ok && found.document).toContain('honest');
	});
});
