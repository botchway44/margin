import { MessageRole, MessageType } from '#lib/enums/index.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import { compactionCut, sliceAtLastCompaction } from '#lib/utils/compaction.ts';
import { describeDrop, selectNextToDrop } from '#lib/utils/next-to-drop.ts';
import { describe, expect, it } from 'vitest';

let n = 0;
const msg = (role: MessageRole, content: string, extra: Partial<DatabaseMessage> = {}): DatabaseMessage =>
	({ children: [], content, convId: 'c', id: `m${n++}`, parent: null, role, timestamp: 1_000_000 + n * 1000, type: MessageType.TEXT, ...extra }) as DatabaseMessage;
const root = () => msg(MessageRole.SYSTEM, '', { type: MessageType.ROOT });
const user = (t: string) => msg(MessageRole.USER, t);
const answer = (t: string, calls?: Array<{ id: string; name: string }>) =>
	msg(MessageRole.ASSISTANT, t, calls ? { toolCalls: JSON.stringify(calls.map((c) => ({ function: { arguments: '{}', name: c.name }, id: c.id, type: 'function' }))) } : {});
const tool = (id: string, t: string) => msg(MessageRole.TOOL, t, { toolCallId: id });

describe('next to drop: what the next compaction would fold', () => {
	const chat = [root(), user('one'), answer('a1', [{ id: 't1', name: 'read_file' }]), tool('t1', 'x'.repeat(5000)), user('two'), answer('a2', [{ id: 't2', name: 'grep_search' }]), tool('t2', 'y'.repeat(900)), user('three'), answer('a3'), user('four'), answer('a4')];

	it('is exactly the messages before the cut the real compaction makes, same inputs', () => {
		const view = sliceAtLastCompaction(chat);
		const preserve = 2;
		const cut = compactionCut(view, preserve) as number;
		const sel = selectNextToDrop(view, preserve);

		expect(sel?.items.map((i) => i.id)).toEqual(view.slice(0, cut).filter((m) => m.type !== MessageType.ROOT && m.role !== MessageRole.SYSTEM && m.type !== MessageType.COMPACTION).map((m) => m.id));
	});

	it('is null when nothing lies before the kept steps (nothing to fold)', () => {
		expect(selectNextToDrop(sliceAtLastCompaction([root(), user('hi'), answer('yo')]), 5)).toBeNull();
	});

	it('names tool results by the tool that made them, answers and messages by who wrote them, and carries no text preview', () => {
		const sel = selectNextToDrop(sliceAtLastCompaction(chat), 2);
		const kinds = sel?.items.map((i) => i.name);

		expect(kinds).toContain('read_file');
		expect(kinds).toContain('grep_search');
		expect(kinds).toContain('Your message');
		expect(kinds).toContain('Answer');

		for (const item of sel?.items ?? []) expect(Object.keys(item).sort()).toEqual(['id', 'images', 'kind', 'name', 'text', 'when']);
	});

	it('describes it: how many, the total, the oldest first, and the biggest tool results by size', () => {
		const sel = selectNextToDrop(sliceAtLastCompaction(chat), 2)!;
		const tokens = sel.items.map((i) => (i.kind === 'tool' ? Math.ceil(i.text.length / 4) : 5));
		const drop = describeDrop(sel.items, tokens, true);

		expect(drop.count).toBe(sel.items.length);
		expect(drop.tokens).toBe(tokens.reduce((a, b) => a + b, 0));
		expect(drop.exact).toBe(true);
		expect(drop.biggest.map((b) => b.name)).toEqual(['read_file', 'grep_search']);
		expect(drop.biggest[0].tokens).toBeGreaterThan(drop.biggest[1].tokens);
		expect(drop.oldest[0].id).toBe(sel.items[0].id);
		expect(drop.oldest.length).toBeLessThanOrEqual(5);
	});

	it('works after an earlier compaction: only what is after its boundary can be folded', () => {
		const old = [root(), user('old1'), answer('old2'), msg(MessageRole.ASSISTANT, 'summary text', { type: MessageType.COMPACTION })];
		const after = [user('n1'), answer('n2'), user('n3'), answer('n4')];
		const sel = selectNextToDrop(sliceAtLastCompaction([...old, ...after]), 1);

		expect(sel?.items.every((i) => !['old1', 'old2'].includes(i.text))).toBe(true);
	});
});
