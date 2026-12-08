import { MessageRole } from '#lib/enums/index.ts';
import type { ApiChatMessageData } from '#lib/types/index.ts';
import { estimateRequestTokens, fitToContext, resetTrimMemory, TRIM_TARGET } from '#lib/utils/context-fit.ts';
import { beforeEach, describe, expect, it } from 'vitest';

beforeEach(() => resetTrimMemory());

const K = 3500; // characters of 1000 tokens
const m = (role: string, chars: number, extra: object = {}) =>
	({ role, content: 'x'.repeat(chars), ...extra }) as unknown as ApiChatMessageData;
const text = (msg: ApiChatMessageData) => msg.content as string;

// system, user, then a tool loop: assistant -> tool (3000 tokens) four times
function loop(): ApiChatMessageData[] {
	const list = [m(MessageRole.SYSTEM, 350), m(MessageRole.USER, 350)];

	for (let i = 0; i < 4; i++) list.push(m(MessageRole.ASSISTANT, 35), m(MessageRole.TOOL, 3 * K));

	return list;
}

describe('fitToContext', () => {
	it('returns a request that fits untouched (same array, so the cache prefix is stable)', () => {
		const list = loop();

		expect(fitToContext(list, 100_000)).toBe(list);
	});

	it('removes the oldest tool results first and keeps the newest two', () => {
		const list = loop(); // ~12,300 tokens
		const out = fitToContext(list, 8000);

		expect(estimateRequestTokens(out)).toBeLessThanOrEqual(8000);
		expect(text(out[3])).toContain('removed to fit the context window'); // oldest tool result
		expect(text(out[out.length - 1])).toHaveLength(3 * K); // newest untouched
		expect(text(out[out.length - 3])).toHaveLength(3 * K); // second newest untouched
	});

	it('never changes the roles, the order or the number of messages', () => {
		const list = loop();
		const out = fitToContext(list, 5000);

		expect(out.map((x) => x.role)).toEqual(list.map((x) => x.role));
	});

	it('does not change the input list or its messages', () => {
		const list = loop();
		const copy = JSON.stringify(list);

		fitToContext(list, 3000);

		expect(JSON.stringify(list)).toBe(copy);
	});

	it('cuts the biggest result when removing old ones is not enough', () => {
		const list = [m(MessageRole.USER, 350), m(MessageRole.ASSISTANT, 35), m(MessageRole.TOOL, 40 * K)];
		const out = fitToContext(list, 20_000);

		expect(estimateRequestTokens(out)).toBeLessThanOrEqual(20_000);
		expect(text(out[2])).toContain('Cut to fit the context window');
		expect(text(out[2]).startsWith('xxxx')).toBe(true); // the head is kept
	});

	it('keeps the tool call arguments and ids so the pairing stays valid', () => {
		const call = [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a"}' } }];
		const list = [
			m(MessageRole.USER, 35),
			m(MessageRole.ASSISTANT, 0, { tool_calls: call }),
			m(MessageRole.TOOL, 5 * K, { tool_call_id: 'c1' }),
			m(MessageRole.ASSISTANT, 35),
			m(MessageRole.TOOL, 5 * K, { tool_call_id: 'c2' }),
			m(MessageRole.ASSISTANT, 35),
			m(MessageRole.TOOL, 5 * K, { tool_call_id: 'c3' })
		];
		const out = fitToContext(list, 11_000);

		expect(out[1].tool_calls).toEqual(call);
		expect(out[2].tool_call_id).toBe('c1');
		expect(text(out[2])).toContain('removed');
	});

	it('gives up gracefully when nothing can be shrunk', () => {
		const list = [m(MessageRole.USER, 100 * K)];

		expect(fitToContext(list, 1000)).toEqual(list);
	});
});

// a chat in a tool loop: system, user, then n x (assistant, tool of 1000 tokens), every tool result with its own id
function longLoop(n: number): ApiChatMessageData[] {
	const list = [m(MessageRole.SYSTEM, 350), m(MessageRole.USER, 350)];

	for (let i = 0; i < n; i++) list.push(m(MessageRole.ASSISTANT, 35), m(MessageRole.TOOL, K + i, { tool_call_id: `t${i}` }));

	return list;
}
const stubbedCount = (list: ApiChatMessageData[]) => list.filter((x) => x.role === MessageRole.TOOL && text(x).includes('removed to fit')).length;

describe('fitToContext trims once and deep', () => {
	it('when it must trim, goes down to 70% of the limit, not just under it', () => {
		const out = fitToContext(longLoop(20), 15_000); // ~20,000 tokens in

		expect(TRIM_TARGET).toBe(0.7);
		expect(estimateRequestTokens(out)).toBeLessThanOrEqual(15_000 * 0.7);
		expect(estimateRequestTokens(out)).toBeGreaterThan(15_000 * 0.7 - 1500); // and not far below it
	});

	it('the next requests keep the same stubbed prefix: nothing more is removed while they still fit', () => {
		const first = fitToContext(longLoop(20), 15_000);
		const stubsBefore = stubbedCount(first);

		for (let n = 21; n <= 24; n++) {
			const next = fitToContext(longLoop(n), 15_000);

			expect(stubbedCount(next)).toBe(stubsBefore);
			// the oldest messages are byte-identical to the first request's, so the model's cached prefix is reused
			expect(JSON.stringify(next.slice(0, first.length - 4))).toBe(JSON.stringify(first.slice(0, first.length - 4)));
		}
	});

	it('trims again, deep, only once the limit is passed again', () => {
		const first = fitToContext(longLoop(20), 15_000);
		const later = fitToContext(longLoop(32), 15_000); // far past the limit again

		expect(estimateRequestTokens(later)).toBeLessThanOrEqual(15_000 * 0.7);
		expect(stubbedCount(later)).toBeGreaterThan(stubbedCount(first));
	});

	it('a different chat that reuses a tool call id is not stubbed by another chat\'s memory', () => {
		fitToContext(longLoop(20), 15_000);
		const other = [m(MessageRole.USER, 35), m(MessageRole.ASSISTANT, 35), m(MessageRole.TOOL, 700, { tool_call_id: 't0' })];

		expect(fitToContext(other, 15_000)).toBe(other);
	});
});

describe('fitForSummary', () => {
	it('keeps only the start and end of the longest older messages, never the last two or the system message', async () => {
		const { fitForSummary } = await import('#lib/utils/context-fit.ts');
		const list = [
			m(MessageRole.SYSTEM, 3500),
			m(MessageRole.USER, 4 * K),
			m(MessageRole.ASSISTANT, 4 * K),
			m(MessageRole.USER, 4 * K),
			m(MessageRole.ASSISTANT, 4 * K)
		];
		const out = fitForSummary(list, 12_000); // about 17,000 tokens in

		expect(estimateRequestTokens(out)).toBeLessThanOrEqual(12_000);
		expect(text(out[0])).toHaveLength(3500);
		expect(text(out[3])).toHaveLength(4 * K); // second to last: untouched
		expect(text(out[4])).toHaveLength(4 * K); // last: untouched
		expect(text(out[1])).toContain('left out');
		expect(out.map((x) => x.role)).toEqual(list.map((x) => x.role));
	});

	it('returns the same array when it already fits', async () => {
		const { fitForSummary } = await import('#lib/utils/context-fit.ts');
		const list = [m(MessageRole.USER, 350)];

		expect(fitForSummary(list, 25_000)).toBe(list);
	});
});
