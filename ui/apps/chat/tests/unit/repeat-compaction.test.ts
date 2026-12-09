import { MessageRole, MessageType } from '#lib/enums/index.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import {
	canCompactMessages,
	compactionCut,
	estimateMessageTokens,
	preserveWithinBudget,
	sliceAtLastCompaction
} from '#lib/utils/index.ts';
import { describe, expect, it } from 'vitest';

const K = 3500; // characters of 1000 tokens
let n = 0;
function msg(role: MessageRole, chars: number, extra: Partial<DatabaseMessage> = {}): DatabaseMessage {
	return {
		children: [],
		content: 'x'.repeat(chars),
		convId: 'c',
		id: `m${n++}`,
		parent: null,
		role,
		timestamp: n,
		type: MessageType.TEXT,
		...extra
	} as DatabaseMessage;
}
const root = () => msg(MessageRole.SYSTEM, 0, { type: MessageType.ROOT });
const pairs = (count: number, tokens: number) =>
	Array.from({ length: count }, (_, i) =>
		msg(i % 2 === 0 ? MessageRole.USER : MessageRole.ASSISTANT, tokens * 3.5)
	);

/** what the chat store does: the branch since the last compaction, and whether it can be compacted */
function decide(branch: DatabaseMessage[], preserveTokens = 3000, steps = 5) {
	const view = sliceAtLastCompaction(branch);
	const preserve = preserveWithinBudget(view, steps, preserveTokens);
	const tokens = view.reduce((s, m) => s + estimateMessageTokens(m), 0);

	return { canCompact: canCompactMessages(branch, preserve), preserve, tokens, view, cut: compactionCut(view, preserve) };
}

describe('compacting again and again', () => {
	it('a first compaction is possible on a big chat', () => {
		const branch = [root(), ...pairs(12, 2500)];

		expect(decide(branch).canCompact).toBe(true);
	});

	it('a second compaction is possible after more messages follow the first summary', () => {
		const first = [root(), ...pairs(12, 2500)];
		const node = msg(MessageRole.USER, 2 * K, { type: MessageType.COMPACTION, kept: 0 } as Partial<DatabaseMessage>);
		const branch = [...first, node, ...pairs(12, 2500)];
		const d = decide(branch);

		expect(d.tokens).toBeGreaterThan(22_900);
		expect(d.canCompact).toBe(true);
	});

	it('also when the first compaction kept some steps as written', () => {
		const first = [root(), ...pairs(12, 2500)];
		const node = msg(MessageRole.USER, 2 * K, { type: MessageType.COMPACTION, kept: 1 } as Partial<DatabaseMessage>);
		const branch = [...first.slice(0, -1), node, first.at(-1)!, ...pairs(12, 2500)];

		expect(decide(branch).canCompact).toBe(true);
	});

	it('and a third time, and a fourth', () => {
		let branch: DatabaseMessage[] = [root(), ...pairs(12, 2500)];

		for (let round = 0; round < 4; round++) {
			const d = decide(branch);

			expect(d.canCompact, `round ${round}`).toBe(true);
			const node = msg(MessageRole.USER, 2 * K, { type: MessageType.COMPACTION, kept: d.preserve } as Partial<DatabaseMessage>);
			const cutAt = branch.length; // the node goes at the end, like the store does

			branch = [...branch.slice(0, cutAt), node, ...pairs(12, 2500)];
		}
	});

	it('the already-sliced view must not be sliced again by the auto-compact check', () => {
		const first = [root(), ...pairs(12, 2500)];
		const node = msg(MessageRole.USER, 2 * K, { type: MessageType.COMPACTION, kept: 0 } as Partial<DatabaseMessage>);
		const branch = [...first, node, ...pairs(12, 2500)];
		const once = sliceAtLastCompaction(branch);
		const twice = sliceAtLastCompaction(once);

		// slicing twice must not change what the model would read
		expect(twice.map((m) => m.id)).toEqual(once.map((m) => m.id));
		expect(twice.find((m) => m.type === MessageType.COMPACTION)?.content).toBe(
			once.find((m) => m.type === MessageType.COMPACTION)?.content
		);
	});
});

describe('keeping earlier notes', () => {
	it('adds a part after the earlier notes and leaves the earlier notes untouched', async () => {
		const { appendNotes } = await import('#lib/utils/index.ts');
		const earlier = 'The secret word is BANANA-7731.';
		const second = appendNotes(earlier, 'Then we talked about tides.');
		const third = appendNotes(second, 'Then violins.');

		expect(second.startsWith(earlier)).toBe(true);
		expect(third.startsWith(second)).toBe(true);
		expect(third).toContain('BANANA-7731');
		expect(third.match(/Later in the conversation/g)).toHaveLength(2);
	});

	it('appends while the notes are small and falls back to a full summary when they are big', async () => {
		const { canAppendNotes } = await import('#lib/utils/index.ts');

		expect(canAppendNotes(null)).toBe(false);
		expect(canAppendNotes('   ')).toBe(false);
		expect(canAppendNotes('x'.repeat(3500 * 4))).toBe(true); // ~4,000 tokens
		expect(canAppendNotes('x'.repeat(3500 * 6))).toBe(false); // ~6,000 tokens: over the cap
	});
});

describe('saved files are mentioned to the model', () => {
	it('adds where the original text lives when a folder is set, and nothing when it is not', async () => {
		const { setEpisodesDir } = await import('#lib/utils/index.ts');
		const node = msg(MessageRole.USER, 300, { type: MessageType.COMPACTION, kept: 0, convId: 'conv-1' } as Partial<DatabaseMessage>);
		const branch = [msg(MessageRole.SYSTEM, 0, { type: MessageType.ROOT }), ...pairs(2, 100), node, ...pairs(2, 100)];
		const framed = () => sliceAtLastCompaction(branch).find((m) => m.type === MessageType.COMPACTION)!.content;

		setEpisodesDir('conv-1', null);
		expect(framed()).not.toContain('saved word for word');

		setEpisodesDir('conv-1', '/home/me/.margin/chats/conv-1/episodes');
		expect(framed()).toContain('/home/me/.margin/chats/conv-1/episodes/');
		expect(framed()).toContain('grep_search');
		// cutting an already cut list again does not add it twice
		expect(sliceAtLastCompaction(sliceAtLastCompaction(branch)).find((m) => m.type === MessageType.COMPACTION)!.content).toBe(framed());

		setEpisodesDir('conv-1', null);
	});
});
