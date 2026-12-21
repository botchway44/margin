// The pieces of "This chat" that need no screen (C-497 S3): the path bar's pieces, the empty words, the words for a folder that cannot be opened, the ~/ path turned back into a real one,
// and the browser opening on the list of folders only when the chat has folders besides its own.
import {
	barPieces,
	emptyOwnWords,
	folderProblem,
	HOME,
	HOME_CRUMB,
	OWN_ROOT
} from '#lib/utils/files-path.ts';
import { expandHome } from '#lib/utils/files-root-actions.svelte.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('barPieces', () => {
	it('starts at "This chat" once the chat has a list of folders, and names the folder after it', () => {
		expect(barPieces(HOME, '', '', true)).toEqual([{ label: 'This chat', path: HOME_CRUMB }]);
		expect(barPieces(OWN_ROOT, 'work/charts', '', true).map((c) => c.label)).toEqual([
			'This chat',
			'Made in this chat',
			'charts'
		]);
		expect(barPieces(OWN_ROOT, 'work/charts', '', true).map((c) => c.path)).toEqual([
			HOME_CRUMB,
			'work',
			'work/charts'
		]);
		expect(
			barPieces('a1b2c3d4e5f60718', 'docs/x', 'Papers', true).map((c) => [c.label, c.path])
		).toEqual([
			['This chat', HOME_CRUMB],
			['Papers', ''],
			['docs', 'docs'],
			['x', 'docs/x']
		]);
	});

	it('keeps the bar a chat always had when it has no other folder', () => {
		expect(barPieces(OWN_ROOT, 'work/charts', '', false).map((c) => c.label)).toEqual([
			'This chat',
			'charts'
		]);
	});
});

describe('words', () => {
	it('an empty folder never claims more than it knows', () => {
		expect(emptyOwnWords(false)).toBe(
			'Nothing in this chat yet. What I make or download here shows up here.'
		);
		expect(emptyOwnWords(true)).toContain('Nothing made in this chat yet.');
	});

	it('says why a folder has no way in', () => {
		expect(folderProblem('missing')).toBe('This folder is not there any more.');
		expect(folderProblem('notfolder')).toBe('This is not a folder any more.');
		expect(folderProblem('unreadable')).toBe('This folder cannot be read.');
	});

	it('turns ~/ back into the real path, and a path outside home stays as it is', () => {
		expect(expandHome('~/Papers', '/Users/me')).toBe('/Users/me/Papers');
		expect(expandHome('~', '/Users/me/')).toBe('/Users/me/');
		expect(expandHome('/Volumes/x/Papers', null)).toBe('/Volumes/x/Papers');
		expect(expandHome('~/Papers', null)).toBeNull();
	});
});

describe('opening on the list', () => {
	afterEach(() => vi.unstubAllGlobals());

	async function open(roots: object[]) {
		vi.stubGlobal('fetch', async (input: string) => {
			const url = new URL(input);

			if (url.pathname === '/api/ui-token') return new Response(JSON.stringify({ token: 't' }));

			if (url.pathname === '/api/artifacts/roots')
				return new Response(JSON.stringify({ leftOut: { count: 0, reasons: [] }, roots }));

			return new Response(
				JSON.stringify({ chat: 'c1', entries: [], hiddenCount: 0, more: 0, path: 'work' })
			);
		});

		const { FilesBrowser } = await import('#lib/utils/files-browser.svelte.ts');
		const b = new FilesBrowser();

		b.setChat('c1');
		b.restore(null, true);

		return b;
	}

	it('shows the list when there is a folder besides its own', async () => {
		const b = await open([
			{ key: 'chat', label: 'Made in this chat', own: true },
			{ key: 'a1b2c3d4e5f60718', label: 'Papers', path: '~/Papers' }
		]);

		await vi.waitFor(() => expect(b.roots).not.toBeNull());
		expect(b.root).toBe(HOME);
		expect(b.hasHome).toBe(true);
	});

	it('goes straight to its own folder when there is none', async () => {
		const b = await open([{ key: 'chat', label: 'Made in this chat', own: true }]);

		await vi.waitFor(() => expect(b.root).toBe(OWN_ROOT));
		expect(b.hasHome).toBe(false);
	});
});
