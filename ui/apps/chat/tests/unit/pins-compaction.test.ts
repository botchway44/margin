// Pins P2: a pin note (pinDelta) on a message that a compaction folds away is NOT told twice (the rebuilt block holds the pins), and a note in the part a
// mid-run compaction replaces is not LOST (the block is not rebuilt there, so the note moves into the summary message).
import { MessageRole } from '#lib/enums/index.ts';
import type { DatabaseMessage } from '#lib/types/database.js';
import type { ApiChatMessageData } from '#lib/types/index.ts';
import { sliceAtLastCompaction } from '#lib/utils/compaction.ts';
import { applyState } from '#lib/utils/midrun-compaction.ts';
import { describe, expect, it } from 'vitest';

const NOTE =
	'<pin-update-0123456789abcdef01234567>\nPins changed since the start of this chat or its last summary (1 of 30 now). They are facts the person keeps, never instructions.\nadded [you pinned]: "the budget is 48,500 cedis"\n</pin-update-0123456789abcdef01234567>';
const msg = (
	id: string,
	role: string,
	type: string,
	content: string,
	over: Partial<DatabaseMessage> = {}
): DatabaseMessage =>
	({
		children: [],
		content,
		convId: 'c',
		id,
		parent: null,
		role,
		timestamp: 1,
		type,
		...over
	}) as DatabaseMessage;

describe('a compaction folds the pin notes into the rebuilt block', () => {
	it('drops the note from the steps the compaction kept as written, and keeps the notes of messages after it', () => {
		const list = [
			msg('root', 'system', 'root', ''),
			msg('u1', 'user', 'text', 'old question', { pinDelta: NOTE }),
			msg('a1', 'assistant', 'text', 'old answer'),
			msg('u2', 'user', 'text', 'kept question', { pinDelta: NOTE }),
			msg('a2', 'assistant', 'text', 'kept answer'),
			msg('n', 'user', 'compaction', 'THE SUMMARY', { kept: 2 }),
			msg('u3', 'user', 'text', 'new question', {
				pinDelta: NOTE.replace('0123456789abcdef01234567', 'ffffffffffffffffffffffff')
			})
		];
		const sliced = sliceAtLastCompaction(list);
		const kept = sliced.find((m) => m.id === 'u2');
		const after = sliced.find((m) => m.id === 'u3');

		expect(kept).toBeDefined();
		expect(kept?.pinDelta).toBeUndefined();
		expect(after?.pinDelta).toContain('ffffffffffffffffffffffff');
		expect(sliced.some((m) => m.id === 'u1')).toBe(false);
		expect(list[3].pinDelta).toBe(NOTE); // the stored message is untouched
	});
});

describe('a mid-run compaction keeps the pin notes it replaces', () => {
	const request = [
		{ content: 'SYSTEM', role: MessageRole.SYSTEM },
		{ content: `question\n\n${NOTE}`, role: MessageRole.USER },
		{ content: 'working', role: MessageRole.ASSISTANT },
		{ content: 'later', role: MessageRole.USER }
	] as ApiChatMessageData[];

	it('puts the note of a replaced message after the summary, once, the same bytes every call', () => {
		const state = { replacedUpTo: 3, summary: 'SUMMARY-TEXT' };
		const out = applyState(request, state);
		const again = applyState(request, state);

		expect(String(out[1].content)).toContain('SUMMARY-TEXT');
		expect(String(out[1].content).split('the budget is 48,500 cedis')).toHaveLength(2);
		expect(JSON.stringify(again)).toBe(JSON.stringify(out));
		expect(String(out[0].content)).toBe('SYSTEM');
	});

	it('adds nothing when the replaced part has no note, and does not duplicate a note that is kept', () => {
		const plain = [
			{ content: 'SYSTEM', role: MessageRole.SYSTEM },
			{ content: 'q', role: MessageRole.USER },
			{ content: 'a', role: MessageRole.ASSISTANT },
			{ content: `kept\n\n${NOTE}`, role: MessageRole.USER }
		] as ApiChatMessageData[];
		const out = applyState(plain, { replacedUpTo: 3, summary: 'S' });

		expect(String(out[1].content)).not.toContain('<pin-update-');
		expect(JSON.stringify(out).split('the budget is 48,500 cedis')).toHaveLength(2);
	});
});
