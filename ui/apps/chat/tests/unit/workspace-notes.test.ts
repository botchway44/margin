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

const json = (body: unknown, status = 200) => () =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function freshModule() {
	vi.resetModules();

	return import('#lib/services/learning-memory.ts');
}

afterEach(() => vi.unstubAllGlobals());

// the first test imports the module's whole store graph cold (about 8 s on this Mac), which is over vitest's 5 s default
describe('opened folder', () => {
	it('is loaded next to the learning notes', { timeout: 30_000 }, async () => {
		fakeStore({
			'/api/memory': json({ text: 'RULES' }),
			'/api/workspace': json({ path: '/Users/me/project', text: 'MAP OF PROJECT' })
		});
		const m = await freshModule();

		await m.ensureLearningMemory();

		expect(m.learningMemoryText()).toBe('RULES');
		expect(m.workspaceText()).toBe('MAP OF PROJECT');
		expect(m.workspacePath()).toBe('/Users/me/project');
	});

	it('is empty when none is open', async () => {
		fakeStore({
			'/api/memory': json({ text: '' }),
			'/api/workspace': json({ path: null, text: '', recent: [] })
		});
		const m = await freshModule();

		await m.ensureLearningMemory();

		expect(m.workspacePath()).toBeNull();
		expect(m.workspaceText()).toBe('');
	});

	it('does not break the notes when the store has no workspace endpoint', async () => {
		fakeStore({
			'/api/memory': json({ text: 'RULES' }),
			'/api/workspace': json({ error: 'not found' }, 404)
		});
		const m = await freshModule();

		await m.ensureLearningMemory();

		expect(m.learningMemoryText()).toBe('RULES');
		expect(m.workspacePath()).toBeNull();
	});
});

describe('refreshing the folder description', () => {
	it('picks up changed working notes without reloading the page', async () => {
		let text = 'NOTES: first';

		fakeStore({
			'/api/memory': json({ text: '' }),
			'/api/workspace': () =>
				new Response(JSON.stringify({ path: '/p', text }), { status: 200 })
		});
		const m = await freshModule();

		await m.ensureLearningMemory();
		expect(m.workspaceText()).toBe('NOTES: first');

		text = 'NOTES: second';
		await m.refreshWorkspace();

		expect(m.workspaceText()).toBe('NOTES: second');
	});

	it('keeps the old text when the store cannot be reached', async () => {
		fakeStore({
			'/api/memory': json({ text: '' }),
			'/api/workspace': json({ path: '/p', text: 'KEEP ME' })
		});
		const m = await freshModule();

		await m.ensureLearningMemory();
		vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('down'))));
		await m.refreshWorkspace();

		expect(m.workspaceText()).toBe('KEEP ME');
	});
});
