import { describe, expect, it } from 'vitest';
import { buildWebToolDefinitions, formatWebReply, toWebRequest, WEB_TOOLS } from '#lib/utils/web-tool.ts';

describe('web tools', () => {
	it('builds the two tools, and says when to use the browser instead', () => {
		const defs = buildWebToolDefinitions();

		expect(defs.map((t) => t.function.name)).toEqual([...WEB_TOOLS]);
		for (const d of defs) expect(d.function.description).toMatch(/browser tools only when a page needs clicking, logging in or JavaScript/);
	});

	it('builds store requests and refuses bad arguments', () => {
		expect(toWebRequest('web_fetch', { url: ' https://example.com/a ' })).toEqual({ body: { url: 'https://example.com/a' }, path: '/api/web/fetch' });
		expect(toWebRequest('web_search', { query: 'Accra population' })).toEqual({ body: { count: 8, query: 'Accra population' }, path: '/api/web/search' });
		expect(toWebRequest('web_fetch', { url: 'file:///etc/passwd' })).toHaveProperty('error');
		expect(toWebRequest('web_fetch', {})).toHaveProperty('error');
		expect(toWebRequest('web_search', { query: '  ' })).toHaveProperty('error');
	});

	it('returns the store text, or says plainly it got nothing', () => {
		expect(formatWebReply({ content: 'hello' })).toBe('hello');
		expect(formatWebReply({})).toMatch(/nothing/);
	});
});
