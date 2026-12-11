// C-284: the size a compaction shrank is worked out when the branch changes, not once per streamed token.

import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { useCompactionTokensBefore } from '#lib/hooks/use-compaction-tokens-before.svelte.ts';
import type { DatabaseMessage } from '#lib/types/database.js';
import { flushSync } from 'svelte';
import { compactionTokensBefore } from '#lib/utils/compaction.ts';
import { beforeEach, describe, expect, it } from 'vitest';

let hits = 0;
const counted: typeof compactionTokensBefore = (messages, node) => {
	hits++;

	return compactionTokensBefore(messages, node);
};

function msg(n: number, over: Partial<DatabaseMessage> = {}): DatabaseMessage {
	return {
		children: [],
		content: `m${n}`,
		convId: 'c',
		id: `m${n}`,
		parent: n ? `m${n - 1}` : null,
		role: n % 2 ? 'user' : 'assistant',
		timestamp: n,
		type: 'text',
		...over
	} as DatabaseMessage;
}

/** 0..19 with an assistant turn stamped at 12, a compaction node at 15, a streaming reply at the end. */
function branch(): DatabaseMessage[] {
	return Array.from({ length: 20 }, (_, n) =>
		n === 12
			? msg(n, {
					role: 'assistant',
					timings: { cache_n: 100, predicted_n: 20, prompt_n: 80 } as never
				})
			: n === 15
				? msg(n, { role: 'assistant', type: 'compaction' })
				: msg(n)
	);
}

beforeEach(() => {
	conversationsStore.activeMessages = branch();
	hits = 0;
});

describe('the compaction header size', () => {
	it('is not worked out again while only the streaming message changes', () => {
		const node = conversationsStore.activeMessages[15];
		let tokens: () => number | null = () => null;
		const stop = $effect.root(() => {
			const size = useCompactionTokensBefore(() => node, counted);

			$effect(() => {
				tokens = () => size.value;
				void size.value;
			});
		});

		flushSync();
		expect(tokens()).toBe(200);

		const before = hits;
		const last = conversationsStore.activeMessages.length - 1;

		for (let i = 1; i <= 200; i++) {
			conversationsStore.updateMessageAtIndex(last, {
				content: 'x'.repeat(i),
				timings: { predicted_n: i } as never
			});
			flushSync();
		}

		expect(hits - before).toBe(0);
		stop();
	});

	it('is not worked out again while the summary itself streams in, nor when the row gets a new object for the same node', () => {
		let current = conversationsStore.activeMessages[15];
		let swap: (next: DatabaseMessage) => void = () => {};
		const stop = $effect.root(() => {
			let node = $state.raw(current);
			const size = useCompactionTokensBefore(() => node, counted);

			swap = (next) => (node = next);
			$effect(() => void size.value);
		});

		flushSync();

		const before = hits;

		for (let i = 1; i <= 100; i++) {
			conversationsStore.updateMessageAtIndex(15, { content: 'summary '.repeat(i) });
			current = { ...conversationsStore.activeMessages[15] };
			swap(current);
			flushSync();
		}

		expect(hits - before).toBe(0);
		stop();
	});

	it('is worked out again when a message is added, when one is removed, and when the branch is replaced', () => {
		const node = conversationsStore.activeMessages[15];
		const stop = $effect.root(() => {
			const size = useCompactionTokensBefore(() => node, counted);

			$effect(() => void size.value);
		});

		flushSync();

		let at = hits;

		conversationsStore.activeMessages.push(msg(20));
		flushSync();
		expect(hits).toBeGreaterThan(at);

		at = hits;
		conversationsStore.activeMessages.pop();
		flushSync();
		expect(hits).toBeGreaterThan(at);

		at = hits;
		conversationsStore.activeMessages = branch();
		flushSync();
		expect(hits).toBeGreaterThan(at);
		stop();
	});
});
