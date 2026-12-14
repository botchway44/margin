import { afterEach, describe, expect, it, vi } from 'vitest';

// learning-memory only reads serverStore.contextSize (0 = no model loaded, so no ?window= on the routes below). The real store pulls in the props service, the API client and
// the whole enum/util barrels, which made the FIRST dynamic import cold-transform for 5s+ under load (C-177).
vi.mock('#lib/stores/llama-server.svelte.ts', () => ({ serverStore: { contextSize: 0 } }));

function fakeStore(routes: Record<string, () => Response>) {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) => {
			const route = Object.entries(routes).find(([path]) => url.endsWith(path));

			if (!route) throw new Error(`unexpected ${url}`);

			return route[1]();
		})
	);
}

const json =
	(body: unknown, status = 200) =>
	() =>
		new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status });

async function freshModule() {
	vi.resetModules();

	return import('#lib/services/learning-memory.ts');
}

afterEach(() => vi.unstubAllGlobals());

// the first test imports the module's whole store graph cold (about 8 s on this Mac), which is over vitest's 5 s default
describe("a chat's folders", () => {
	it("come with that chat's notes, not from an app-wide folder", { timeout: 30_000 }, async () => {
		fakeStore({
			'/api/defaults': json({ principles: 'P' }),
			'conv=A': json({
				folders: [
					{
						access: 'always',
						branch: 'main',
						guides: ['README.md'],
						label: 'a',
						path: '/Users/me/a'
					}
				],
				folderText: 'MAP OF PROJECT A',
				project: true,
				text: 'RULES-A'
			}),
			'conv=B': json({
				folders: [{ access: 'ask', label: 'b', path: '/Users/me/b' }],
				folderText: 'MAP OF PROJECT B',
				text: 'RULES-B'
			})
		});
		const m = await freshModule();

		await m.ensureLearningMemory('A');
		await m.ensureLearningMemory('B');

		expect(m.learningFolderText('A')).toBe('MAP OF PROJECT A');
		expect(m.learningFolderText('A')).not.toContain('PROJECT B');
		expect(m.learningFolderText('B')).toBe('MAP OF PROJECT B');
		expect(m.learningFolders('A')).toEqual([
			{ access: 'always', branch: 'main', guides: ['README.md'], label: 'a', path: '/Users/me/a' }
		]);
		expect(m.learningFolders('B')[0]?.branch).toBeNull();
	});

	it("are read in the shape the store really sends: the folder's name is under `folder`, not `label` (the Context tab's Environment section)", async () => {
		fakeStore({
			'/api/defaults': json({ principles: '' }),
			'conv=S': json({
				folders: [
					{
						access: 'always',
						attached: true,
						branch: 'feature/x',
						cut: false,
						end: 10,
						folder: 'proj',
						guides: ['AGENTS.md'],
						path: '/Users/me/proj',
						scope: 'folder',
						start: 0
					}
				],
				text: ''
			})
		});
		const m = await freshModule();

		await m.ensureLearningMemory('S');

		expect(m.learningFolders('S')).toEqual([
			{ access: 'always', branch: 'feature/x', guides: ['AGENTS.md'], label: 'proj', path: '/Users/me/proj' }
		]);
	});

	it('are empty for a chat with none, and for no chat at all', async () => {
		fakeStore({ '/api/defaults': json({ principles: '' }), '/api/memory': json({ text: '' }) });
		const m = await freshModule();

		await m.ensureLearningMemory();
		await m.ensureLearningMemory('X');

		expect(m.learningFolderText('X')).toBe('');
		expect(m.learningFolderText()).toBe('');
		expect(m.learningFolders('X')).toEqual([]);
	});

	it('never read the removed app-wide route', async () => {
		const seen: string[] = [];

		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				seen.push(url);

				return new Response(JSON.stringify({ text: 'T' }), { status: 200 });
			})
		);
		const m = await freshModule();

		await m.ensureLearningMemory('A');

		expect(seen.some((u) => u.endsWith('/api/workspace'))).toBe(false);
	});

	it('are re-read with the notes at a compaction', async () => {
		let text = 'FIRST';

		fakeStore({
			'/api/defaults': json({ principles: '' }),
			'/api/pins': json({ pins: [] }),
			'conv=A': () => new Response(JSON.stringify({ folderText: text, text: '' }), { status: 200 })
		});
		const m = await freshModule();

		await m.ensureLearningMemory('A');
		expect(m.learningFolderText('A')).toBe('FIRST');

		text = 'SECOND';
		await m.refreshChatMemory('A').catch(() => undefined);

		expect(m.learningFolderText('A')).toBe('SECOND');
	});
});
