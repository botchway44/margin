import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/stores/llama-server.svelte.ts', () => ({ serverStore: { contextSize: 0 } }));

let urls: string[] = [];
let allowStatus = 200;

beforeEach(() => {
	urls = [];
	allowStatus = 200;
	vi.resetModules();
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) => {
			urls.push(url);

			if (url.includes('/api/ui-token')) return new Response('{"token":"t"}', { status: 200 });

			return url.includes('/api/folderguard/allow')
				? new Response(JSON.stringify(allowStatus === 200 ? {} : { error: 'no' }), {
						status: allowStatus
					})
				: new Response(JSON.stringify({ folderText: 'FOLDER', text: 'T' }), { status: 200 });
		})
	);
});

afterEach(() => vi.unstubAllGlobals());

describe('allowing a folder attaches it to the chat', () => {
	it('reads the chat notes and folder text again at once', { timeout: 30_000 }, async () => {
		const m = await import('#lib/services/learning-memory.ts');
		const { allowFolder } = await import('#lib/services/folder-guard.ts');

		await m.ensureLearningMemory('A');
		const before = urls.filter((u) => u.includes('/api/memory?conv=A')).length;

		expect(await allowFolder('/p', '/p', 'A')).toBeNull();
		expect(urls.filter((u) => u.includes('/api/memory?conv=A')).length).toBe(before + 1);
	});

	it('does not re-read when the store refused', async () => {
		const m = await import('#lib/services/learning-memory.ts');
		const { allowFolder } = await import('#lib/services/folder-guard.ts');

		await m.ensureLearningMemory('A');
		const before = urls.length;

		allowStatus = 400;
		expect(await allowFolder('/p', '/p', 'A')).toBe('no');
		expect(urls.slice(before).some((u) => u.includes('/api/memory'))).toBe(false);
	});
});
