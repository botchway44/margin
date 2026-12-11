import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeNotebookTool } from '#lib/services/notebook.service.ts';

afterEach(() => vi.restoreAllMocks());

describe('the notebook tools use the read channel (C-184)', () => {
	it.each(['notebook_index', 'notebook_search', 'notebook_resume', 'notebook_read'] as const)('%s sends its one GET with the mark', async (name) => {
		const seen: { mark: string | null; method: string; path: string }[] = [];

		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			seen.push({ mark: new Headers(init?.headers).get('x-margin-access'), method: init?.method ?? 'GET', path: new URL(input.toString()).pathname });

			return new Response(JSON.stringify({ found: [], index: '', resume: '', page: 'text' }), { headers: { 'content-type': 'application/json' } });
		});

		await executeNotebookTool(name, { page: 1, query: 'x' }, 'c-1');

		// the page's own run log (/api/log) is a separate, intended write
		expect(seen.filter((call) => call.path !== '/api/log')).toEqual([{ mark: 'read', method: 'GET', path: '/api/notebook' }]);
	});
});
