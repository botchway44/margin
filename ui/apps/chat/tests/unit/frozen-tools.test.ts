import type { OpenAIToolDefinition } from '#lib/types/index.ts';
import { FrozenToolLists, sortByName } from '#lib/utils/frozen-tools.ts';
import { describe, expect, it } from 'vitest';

const def = (name: string): OpenAIToolDefinition =>
	({ function: { description: `${name} text`, name, parameters: { properties: {}, type: 'object' } }, type: 'function' }) as OpenAIToolDefinition;
const names = (list: OpenAIToolDefinition[]) => list.map((d) => d.function.name);

describe('sortByName', () => {
	it('orders a source by name and leaves the input alone', () => {
		const input = [def('b'), def('a'), def('c')];

		expect(names(sortByName(input))).toEqual(['a', 'b', 'c']);
		expect(names(input)).toEqual(['b', 'a', 'c']);
	});
});

describe('FrozenToolLists', () => {
	it('keeps the first request\'s list for the whole chat, and says when more tools are ready', () => {
		const lists = new FrozenToolLists();
		const first = lists.resolve('c1', 'sig', [def('read'), def('write')]);

		expect(first.newToolsReady).toBe(false);

		const later = lists.resolve('c1', 'sig', [def('read'), def('write'), def('gmail_search')]);

		expect(names(later.tools)).toEqual(['read', 'write']);
		expect(later.tools).toBe(first.tools);
		expect(later.newToolsReady).toBe(true);
	});
	it('keeps the same list when a tool disappears (a server dropped), so the prefix holds', () => {
		const lists = new FrozenToolLists();

		lists.resolve('c1', 'sig', [def('a'), def('b')]);

		const later = lists.resolve('c1', 'sig', [def('a')]);

		expect(names(later.tools)).toEqual(['a', 'b']);
		expect(later.newToolsReady).toBe(false);
	});
	it('takes a new snapshot only when the person changes a tool setting', () => {
		const lists = new FrozenToolLists();

		lists.resolve('c1', 'sig-1', [def('a')]);
		lists.resolve('c1', 'sig-1', [def('a'), def('b')]);

		const changed = lists.resolve('c1', 'sig-2', [def('a'), def('b')]);

		expect(names(changed.tools)).toEqual(['a', 'b']);
		expect(changed.newToolsReady).toBe(false);
	});
	it('freezes each chat on its own, and forget drops a chat', () => {
		const lists = new FrozenToolLists();

		lists.resolve('c1', 's', [def('a')]);

		expect(names(lists.resolve('c2', 's', [def('a'), def('b')]).tools)).toEqual(['a', 'b']);

		lists.forget('c1');

		expect(names(lists.resolve('c1', 's', [def('a'), def('b')]).tools)).toEqual(['a', 'b']);
	});
	it('does not freeze an empty list (tools still loading)', () => {
		const lists = new FrozenToolLists();

		lists.resolve('c1', 's', []);

		expect(names(lists.resolve('c1', 's', [def('a')]).tools)).toEqual(['a']);
	});
	it('lists the chat\'s tool names for the connected-sources line', () => {
		const lists = new FrozenToolLists();

		lists.resolve('c1', 's', [def('a'), def('b')]);

		expect([...(lists.offeredNames('c1') ?? [])]).toEqual(['a', 'b']);
		expect(lists.offeredNames('nope')).toBeNull();
	});
	it('keeps the chat\'s connector text with its list, and builds it again after a settings change', () => {
		const lists = new FrozenToolLists();

		let built = 0;

		const build = () => [`line ${++built}`];

		expect(lists.notes('c1', build)).toEqual(['line 1']);

		lists.resolve('c1', 's1', [def('a')]);

		expect(lists.notes('c1', build)).toEqual(['line 2']);
		expect(lists.notes('c1', build)).toEqual(['line 2']);

		lists.resolve('c1', 's2', [def('a')]);

		expect(lists.notes('c1', build)).toEqual(['line 3']);
	});
	it('does not keep text built before its sources loaded', () => {
		const lists = new FrozenToolLists();

		lists.resolve('c1', 's', [def('a')]);

		expect(lists.notes('c1', () => [''], false)).toEqual(['']);
		expect(lists.notes('c1', () => ['ready'])).toEqual(['ready']);
	});
});
