// Review of #663 (same pattern, every sibling): every place that opens a PDF with pdf.js uses the ONE hardened options object. A new opener with the defaults
// (eval on, no size caps) fails here.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../src');

function sources(dir: string): string[] {
	return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(path.join(dir, e.name)) : /\.(ts|svelte)$/.test(e.name) ? [path.join(dir, e.name)] : []));
}

describe('every pdf.js getDocument call', () => {
	it('is given hardenedPdfOptions(...) or the options the slot built from it', () => {
		const calls = sources(root).flatMap((file) =>
			fs
				.readFileSync(file, 'utf8')
				.split('\n')
				.map((line, i) => ({ file: path.relative(root, file), line: line.trim(), n: i + 1 }))
				.filter(({ line }) => /\.getDocument\(/.test(line))
		);

		expect(calls.length).toBeGreaterThanOrEqual(3);

		const loose = calls.filter(({ file, line }) => !/hardenedPdfOptions\(/.test(line) && !(file.endsWith('ask/pdf-open.ts') && /getDocument\(options\)/.test(line)));

		expect(loose).toEqual([]);
	});
});
