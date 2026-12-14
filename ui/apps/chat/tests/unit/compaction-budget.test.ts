import { COMPACTION } from '#lib/constants/compaction.constants.ts';
import { MessageRole, MessageType } from '#lib/enums/index.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import { estimateMessageTokens, preserveWithinBudget } from '#lib/utils/index.ts';
import { describe, expect, it } from 'vitest';

function msg(id: string, role: MessageRole, chars: number, extra?: unknown[]): DatabaseMessage {
	return {
		children: [],
		content: 'x'.repeat(chars),
		convId: 'conv',
		extra,
		id,
		parent: null,
		role,
		timestamp: 0,
		type: MessageType.TEXT
	} as DatabaseMessage;
}

// 3.5 characters per token: 3500 characters is 1000 tokens.
const K = 3500;

describe('estimateMessageTokens', () => {
	it('counts text, attachment text, and a fixed size per image', () => {
		expect(estimateMessageTokens(msg('a', MessageRole.USER, K))).toBe(1000);
		const pdf = { content: 'y'.repeat(K * 2), name: 'a.pdf', type: 'PDF' };

		expect(estimateMessageTokens(msg('b', MessageRole.USER, 0, [pdf]))).toBe(2000);
		const image = { base64Url: 'data:image/png;base64,AAAA', name: 'p.png', type: 'IMAGE' };

		expect(estimateMessageTokens(msg('c', MessageRole.USER, 0, [image]))).toBe(COMPACTION.TOKENS_PER_IMAGE);
		expect(COMPACTION.TOKENS_PER_IMAGE).toBe(1300); // measured, docs/PERFORMANCE.md
	});
});

describe('estimateMessageTokens for a selected thing (docs/plans/select-and-ask.md 3.5)', () => {
	it('counts its quote AND its picture, not one or the other', () => {
		const words = { comment: '', name: 'a', quote: 'y'.repeat(K * 2), type: 'SELECTION' };
		const area = { base64Url: 'data:image/png;base64,AAAA', comment: '', name: 'p', quote: 'y'.repeat(K), type: 'SELECTION' };

		expect(estimateMessageTokens(msg('s', MessageRole.USER, 0, [words]))).toBe(2000);
		expect(estimateMessageTokens(msg('t', MessageRole.USER, 0, [area]))).toBe(1000 + COMPACTION.TOKENS_PER_IMAGE);
	});

	it('counts the person\'s comment too', () => {
		const commented = { comment: 'c'.repeat(K), name: 'a', quote: 'q', type: 'SELECTION' };

		expect(estimateMessageTokens(msg('c', MessageRole.USER, 0, [commented]))).toBeGreaterThanOrEqual(1000);
	});
});

describe('preserveWithinBudget', () => {
	// The shape that filled the window: ten steps, each one a long answer.
	const tenBigSteps = Array.from({ length: 10 }, (_, i) =>
		msg(`m${i}`, i % 2 === 0 ? MessageRole.USER : MessageRole.ASSISTANT, i % 2 === 0 ? 100 : 4 * K)
	);

	it('keeps fewer than the step cap when the steps are big', () => {
		// 5 users (~29 tokens each) and 5 assistants (4000 tokens each): 10 steps is ~20,000 tokens.
		// The newest answer alone is ~4000 tokens, over a 3000 budget: nothing is kept as written.
		expect(preserveWithinBudget(tenBigSteps, 10, 3000)).toBe(0);
		// With room for one answer plus the question before it, two steps are kept, not ten.
		expect(preserveWithinBudget(tenBigSteps, 10, 5000)).toBe(2);
	});

	it('keeps all steps up to the cap when they are small', () => {
		const small = Array.from({ length: 6 }, (_, i) =>
			msg(`s${i}`, i % 2 === 0 ? MessageRole.USER : MessageRole.ASSISTANT, 350)
		);

		expect(preserveWithinBudget(small, 10, 3000)).toBe(6);
		expect(preserveWithinBudget(small, 4, 3000)).toBe(4); // the step cap still applies
	});

	it('keeps nothing when the newest step alone is over budget, or the budget is 0', () => {
		expect(preserveWithinBudget([msg('a', MessageRole.ASSISTANT, 10 * K)], 10, 3000)).toBe(0);
		expect(preserveWithinBudget(tenBigSteps, 10, 0)).toBe(0);
	});

	it('never splits an assistant message from the tool results that follow it', () => {
		const view = [
			msg('u', MessageRole.USER, 350),
			msg('a', MessageRole.ASSISTANT, 350),
			msg('t1', MessageRole.TOOL, 2 * K),
			msg('t2', MessageRole.TOOL, 2 * K)
		];

		// The assistant step with its two tool results is ~4100 tokens: over a 3000 budget as a whole.
		expect(preserveWithinBudget(view, 10, 3000)).toBe(0);
		expect(preserveWithinBudget(view, 10, 4500)).toBe(2);
	});
});
