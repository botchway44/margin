import { sortByName } from '#lib/utils/frozen-tools.ts';
import {
	buildOutputToolDefinitions,
	formatOutputReply,
	OUTPUT_TOOLS,
	toOutputRequest
} from '#lib/utils/output-tool.ts';
import { buildWebToolDefinitions } from '#lib/utils/web-tool.ts';
import { describe, expect, it } from 'vitest';

describe('output_read', () => {
	it('is one tool with a short description, so the frozen tool list stays small', () => {
		const defs = buildOutputToolDefinitions();

		expect(defs.map((t) => t.function.name)).toEqual([...OUTPUT_TOOLS]);
		expect(defs[0].function.description!.length).toBeLessThan(120);
		expect(JSON.stringify(defs).length).toBeLessThan(600);
	});

	it('sorts among the other tools by name like any tool of a frozen list', () => {
		const names = sortByName([...buildWebToolDefinitions(), ...buildOutputToolDefinitions()]).map(
			(t) => t.function.name
		);

		expect(names).toEqual(['output_read', 'web_fetch', 'web_search']);
	});

	it('needs an id, and passes offset and length only when they are whole numbers', () => {
		expect(toOutputRequest({})).toHaveProperty('error');
		expect(toOutputRequest({ id: '  ' })).toHaveProperty('error');
		expect(toOutputRequest({ id: ' abc ' })).toEqual({ body: { id: 'abc' } });
		expect(toOutputRequest({ id: 'abc', length: 100, offset: 6000 })).toEqual({
			body: { id: 'abc', length: 100, offset: 6000 }
		});
		expect(toOutputRequest({ id: 'abc', length: '100', offset: 'x' })).toEqual({
			body: { id: 'abc', length: 100 }
		});
	});

	it('returns the store text, or says plainly it got nothing', () => {
		expect(formatOutputReply({ content: 'piece' })).toBe('piece');
		expect(formatOutputReply({})).toMatch(/nothing/);
	});
});
