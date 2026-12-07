import { describe, expect, it } from 'vitest';
import { buildNotebookToolDefinitions, formatNotebookReply, toNotebookMessages, toNotebookRequest } from '#lib/utils/notebook-tool.ts';

describe('notebook tools', () => {
	it('builds the three tools', () => {
		expect(buildNotebookToolDefinitions().map((t) => t.function.name)).toEqual(['notebook_index', 'notebook_search', 'notebook_read']);
	});

	it('asks the store for the index, a search and a page, and refuses bad arguments', () => {
		expect(toNotebookRequest('notebook_index', {}, 'c-1')).toEqual({ query: 'conv=c-1&what=index' });
		expect(toNotebookRequest('notebook_search', { query: 'code word' }, 'c-1')).toEqual({ query: 'conv=c-1&what=search&q=code%20word' });
		expect(toNotebookRequest('notebook_read', { page: 3 }, 'c-1')).toEqual({ query: 'conv=c-1&what=page&page=3' });
		expect(toNotebookRequest('notebook_read', { page: '../1' }, 'c-1')).toHaveProperty('error');
		expect(toNotebookRequest('notebook_search', {}, 'c-1')).toHaveProperty('error');
	});

	it('keeps what a stored message said and thought', () => {
		const out = toNotebookMessages([
			{ content: 'hi', convId: 'c', id: 'a', parent: null, role: 'user', timestamp: 1, type: 'text' },
			{ content: 'yo', convId: 'c', id: 'b', parent: 'a', reasoningContent: 'greet back', role: 'assistant', timestamp: 2, type: 'text' }
		] as never);

		expect(out.map((m) => [m.id, m.role, m.reasoning])).toEqual([['a', 'user', undefined], ['b', 'assistant', 'greet back']]);
	});

	it('says plainly when nothing is found', () => {
		expect(formatNotebookReply('notebook_search', { found: [] })).toMatch(/No page/);
		expect(formatNotebookReply('notebook_search', { found: [{ page: 2, snippet: 'MANGO-17' }] })).toBe('page 2: MANGO-17');
		expect(formatNotebookReply('notebook_index', { index: '' })).toMatch(/empty/);
	});
});
