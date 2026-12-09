import { describe, expect, it } from 'vitest';
import { removeServerEntry, setServerEnabled } from '#lib/utils/mcp-servers-edit.ts';

const list = JSON.stringify([{ enabled: false, headers: '{"a":"b"}', id: 's1', name: 'One', url: 'https://one.example.com/mcp', future: 7 }, { enabled: true, id: 's2', url: 'https://two.example.com/mcp' }]);

describe('editing the saved MCP server list', () => {
	it('turns one server on and keeps every other field of every server', () => {
		const out = JSON.parse(setServerEnabled(list, 's1', true) ?? '[]');

		expect(out[0]).toEqual({ enabled: true, future: 7, headers: '{"a":"b"}', id: 's1', name: 'One', url: 'https://one.example.com/mcp' });
		expect(out[1].enabled).toBe(true);
		expect(out).toHaveLength(2);
	});

	it('removes only the named server', () => {
		expect(JSON.parse(removeServerEntry(list, 's1') ?? '[]').map((s: { id: string }) => s.id)).toEqual(['s2']);
	});

	it('refuses a server that is not there or a list it cannot read, and never writes an empty list for them', () => {
		expect(removeServerEntry(list, 'nope')).toBeNull();
		expect(setServerEnabled('{not json', 's1', true)).toBeNull();
		expect(removeServerEntry('{"a":1}', 's1')).toBeNull();
		expect(removeServerEntry(undefined, 's1')).toBeNull();
	});
});
