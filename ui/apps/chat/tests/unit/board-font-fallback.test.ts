import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rewriteBoardFontFallback } from '../../scripts/vite-plugin-board-font-fallback.ts';

// The whiteboard makes no outside request: Excalidraw's last-resort font address (esm.sh) is rewritten to the app's own origin at build time.
const dist = join(process.cwd(), 'node_modules/@excalidraw/excalidraw/dist/prod');

describe('board font fallback rewrite', () => {
	it('turns the esm.sh address into one under the page\'s own origin', () => {
		const out = rewriteBoardFontFallback('x=`https://esm.sh/${a}/dist/prod/`;');

		expect(out).toBe('x=`${globalThis.location.origin}/board-assets-fallback/${a}/dist/prod/`;');
	});

	it('leaves code without the address alone', () => {
		expect(rewriteBoardFontFallback('const a = 1;')).toBeNull();
	});

	it('leaves NO esm.sh in any file of the installed library after the rewrite (a library update that moves the address turns this red)', () => {
		const files = readdirSync(dist).filter((f) => f.endsWith('.js'));
		let found = 0;

		for (const f of files) {
			const code = readFileSync(join(dist, f), 'utf8');
			const out = rewriteBoardFontFallback(code) ?? code;

			if (code.includes('esm.sh')) found++;
			expect(out.includes('esm.sh'), f).toBe(false);
		}
		expect(found).toBeGreaterThan(0);
	});
});
