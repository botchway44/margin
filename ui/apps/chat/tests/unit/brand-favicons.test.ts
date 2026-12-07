import { BRAND_FAVICONS, writeBrandFavicons } from '../../scripts/brand-favicons';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const STATIC = resolve(import.meta.dirname, '../../static');

describe('writeBrandFavicons', () => {
	let tmpDir: string;

	beforeEach(() => {
		tmpDir = mkdtempSync(join(tmpdir(), 'favicon-'));
	});

	afterEach(() => {
		rmSync(tmpDir, { force: true, recursive: true });
	});

	it("writes Margin's own light and dark icons unchanged", () => {
		writeBrandFavicons(tmpDir);

		for (const [fileName, source] of Object.entries(BRAND_FAVICONS)) {
			expect(readFileSync(join(tmpDir, fileName), 'utf-8')).toBe(
				readFileSync(join(STATIC, source), 'utf-8')
			);
		}
	});

	it('draws the light-page favicon on an ink tile and the dark one on a light tile', () => {
		writeBrandFavicons(tmpDir);

		expect(readFileSync(join(tmpDir, 'favicon.svg'), 'utf-8')).toContain('rx="116" fill="#111111"');
		expect(readFileSync(join(tmpDir, 'favicon-dark.svg'), 'utf-8')).toContain(
			'rx="116" fill="#FAFAFA"'
		);
	});

	it('does not use the Llama brand artwork', () => {
		for (const source of Object.values(BRAND_FAVICONS)) {
			expect(readFileSync(join(STATIC, source), 'utf-8')).not.toMatch(/llama/i);
		}
	});
});
