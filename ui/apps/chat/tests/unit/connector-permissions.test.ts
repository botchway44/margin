import type { OpenAIToolDefinition } from '#lib/types/index.ts';
import {
	decideCall,
	defaultSetting,
	effectiveSetting,
	isSetting,
	omitBlocked,
	parseDetail,
	parseStored,
	parseToolFull,
	type StoredPermissions
} from '#lib/utils/connector-permissions.ts';
import { FrozenToolLists } from '#lib/utils/frozen-tools.ts';
import { describe, expect, it } from 'vitest';

const def = (name: string): OpenAIToolDefinition =>
	({ function: { description: `${name} does one thing for a person who asked for it.`, name, parameters: { properties: { id: { type: 'string' } }, required: ['id'], type: 'object' } }, type: 'function' }) as OpenAIToolDefinition;
const names = (list: OpenAIToolDefinition[]) => list.map((d) => d.function.name);
const size = (list: OpenAIToolDefinition[]) => JSON.stringify(list).length;

const stored = (over: Partial<StoredPermissions['connectors']> = {}, damaged = false): StoredPermissions => ({ connectors: over, damaged });

describe('the setting in force', () => {
	it('defaults: reads of a server the person added are Always allow, anything that changes things asks, strict servers ask for everything', () => {
		expect(defaultSetting('reads', 'added')).toBe('allow');
		expect(defaultSetting('changes', 'added')).toBe('ask');
		expect(defaultSetting('reads', 'strict')).toBe('ask');
		expect(effectiveSetting(stored(), 'mcp-a', 'get_file', 'reads')).toBe('allow');
		expect(effectiveSetting(stored(), 'mcp-a', 'mystery', 'changes')).toBe('ask');
	});
	it('the tool\'s own entry beats its group\'s, which beats the default', () => {
		const s = stored({ 'mcp-a': { defaults: 'added', groups: { reads: 'blocked' }, known: { create: 'changes', get_file: 'reads', get_node: 'reads' }, tools: { get_node: 'allow' } } });

		expect(effectiveSetting(s, 'mcp-a', 'get_file', 'reads')).toBe('blocked');
		expect(effectiveSetting(s, 'mcp-a', 'get_node', 'reads')).toBe('allow');
		expect(effectiveSetting(s, 'mcp-a', 'create', 'changes')).toBe('ask');
		expect(effectiveSetting(s, 'mcp-other', 'get_file', 'reads')).toBe('allow');
	});
	it('uses the class the STORE recorded for a tool, not a guess: a read the page cannot see hints for is still a read', () => {
		const s = stored({ 'mcp-a': { defaults: 'added', groups: { changes: 'blocked' }, known: { find_note: 'reads', write_note: 'changes' }, tools: {} } });

		expect(effectiveSetting(s, 'mcp-a', 'find_note', 'changes')).toBe('allow');
		expect(effectiveSetting(s, 'mcp-a', 'write_note', 'changes')).toBe('blocked');
		expect(effectiveSetting(s, 'mcp-a', 'never_listed', 'changes')).toBe('blocked'); // a tool the store has not seen counts as one that changes things
		expect(effectiveSetting(s, 'mcp-a', 'never_listed', 'reads')).toBe('allow');
	});
	it('a damaged file blocks everything', () => {
		expect(effectiveSetting(stored({}, true), 'mcp-a', 'get_file', 'reads')).toBe('blocked');
	});
});

describe('reading what the store says', () => {
	it('keeps only well-formed entries and settings', () => {
		const parsed = parseStored({ connectors: { 'mcp-a': { defaults: 'strict', groups: { reads: 'ask', nonsense: 'allow' }, known: { a: 'reads', b: 'maybe' }, tools: { a: 'blocked', b: 'sometimes', c: 5 } }, bad: 'x' }, damaged: false });

		expect(parsed.connectors['mcp-a']).toEqual({ defaults: 'strict', groups: { reads: 'ask' }, known: { a: 'reads' }, tools: { a: 'blocked' } });
		expect(parsed.connectors.bad).toBeUndefined();
	});
	it('treats an answer that is not an object as damaged (nothing is quietly allowed)', () => {
		expect(parseStored(null).damaged).toBe(true);
		expect(parseStored('hello').damaged).toBe(true);
	});
	it('reads the connector page and one tool, and drops rows that are not tools', () => {
		const detail = parseDetail({ claimed: true, groups: { changes: { count: 1, setting: null }, reads: { count: 1, setting: 'allow' } }, id: 'mcp:a', ok: true, tools: [{ group: 'reads', name: 'x', setting: 'allow' }, { nope: 1 }] });

		expect(detail?.tools).toHaveLength(1);
		expect(detail?.groups.changes.setting).toBeNull();
		expect(detail?.groups.reads.setting).toBe('allow');
		expect(parseDetail('x')).toBeNull();
		expect(parseToolFull({ claimed: true, label: 'Notes', tool: { name: 'x', schema: { type: 'object' }, setting: 'ask' } })?.tool.schema).toContain('"type": "object"');
		expect(isSetting('allow') && !isSetting('Allow')).toBe(true);
	});
});

describe('a Blocked tool is left out of the list a chat sends', () => {
	const blocked = (n: string) => n === 'delete_issue';

	it('is absent from a new chat\'s frozen list and the list is smaller, never larger', () => {
		const live = [def('search_issues'), def('get_issue'), def('delete_issue')];
		const lists = new FrozenToolLists();
		const withIt = lists.resolve('before', 'sig', live);
		const without = lists.resolve('after', 'sig', omitBlocked(live, blocked));

		expect(names(without.tools)).toEqual(['search_issues', 'get_issue']);
		expect(size(without.tools)).toBeLessThan(size(withIt.tools));
	});
	it('adds no text: what remains is exactly the same definitions', () => {
		const live = [def('a'), def('b')];

		expect(omitBlocked(live, () => false)).toEqual(live);
		expect(omitBlocked(live, (n) => n === 'a')[0]).toBe(live[1]);
	});
	it('a tool blocked in the middle of a chat stays in that chat\'s frozen list, and the call is refused with plain words', () => {
		const lists = new FrozenToolLists();

		lists.resolve('c1', 'sig', [def('search_issues'), def('delete_issue')]);

		const later = lists.resolve('c1', 'sig', omitBlocked([def('search_issues'), def('delete_issue')], blocked));

		expect(names(later.tools)).toEqual(['search_issues', 'delete_issue']);

		const call = decideCall('blocked', 'delete_issue');

		expect(call.action).toBe('refuse');
		expect(call.action === 'refuse' && call.message).toBe("'delete_issue' is blocked in Connectors, so it was not run. Tell the person it is blocked and that they can unblock it in Connectors. Do not try again.");
	});
});

describe('what a call does', () => {
	it('Blocked refuses, Needs approval asks, Always allow runs', () => {
		expect(decideCall('blocked', 't').action).toBe('refuse');
		expect(decideCall('ask', 't').action).toBe('ask');
		expect(decideCall('allow', 't').action).toBe('run');
	});
});
