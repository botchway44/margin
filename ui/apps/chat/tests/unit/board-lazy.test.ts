import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '../../src');

function sources(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);

		return statSync(path).isDirectory() ? sources(path) : /\.(svelte|ts)$/.test(name) ? [path] : [];
	});
}

describe('the whiteboard is a lazy chunk', () => {
	it('only board-mount.ts imports Excalidraw, and only Board.svelte (with import()) loads board-mount', () => {
		const statics = sources(SRC).filter(
			(f) =>
				/from '@excalidraw\//.test(readFileSync(f, 'utf8')) ||
				/import '@excalidraw\//.test(readFileSync(f, 'utf8'))
		);

		expect(statics.map((f) => f.slice(SRC.length + 1))).toEqual([
			'lib/components/app/board/board-mount.ts'
		]);

		const loaders = sources(SRC).filter(
			(f) => /board-mount/.test(readFileSync(f, 'utf8')) && !f.endsWith('board-mount.ts')
		);

		expect(loaders.map((f) => f.slice(SRC.length + 1))).toEqual([
			'lib/components/app/board/Board.svelte'
		]);

		const loader = readFileSync(join(SRC, 'lib/components/app/board/Board.svelte'), 'utf8');

		expect(loader).toMatch(/import\('\.\/board-mount\.ts'\)/);
		expect(loader).not.toMatch(/^\s*import (?!type).* from '\.\/board-mount/m);
	});

	it('the board is not given a way to reach the network: no library, embeds, AI or collaboration', () => {
		const mount = readFileSync(join(SRC, 'lib/components/app/board/board-mount.ts'), 'utf8');

		expect(mount).toMatch(/validateEmbeddable: false/);
		expect(mount).toMatch(/aiEnabled: false/);
		expect(mount).toMatch(/EXCALIDRAW_ASSET_PATH = assetPath\(\)/);
		expect(mount).not.toMatch(
			/TTDDialog|LiveCollaborationTrigger|isCollaborating|renderEmbeddable/
		);
	});
});
