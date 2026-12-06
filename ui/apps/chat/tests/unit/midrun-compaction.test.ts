import { MessageRole } from '#lib/enums/index.ts';
import type { ApiChatMessageData } from '#lib/types/index.ts';
import {
	MidRunCompactor,
	SUMMARY_NOTE,
	applyState,
	chooseCut,
	leadingSystemCount,
	toolCallsArePaired
} from '#lib/utils/midrun-compaction.ts';
import { describe, expect, it } from 'vitest';

const K = 3500; // characters of 1000 tokens
let n = 0;
const msg = (role: string, chars: number, extra: object = {}) => ({ role, content: 'x'.repeat(chars), ...extra }) as unknown as ApiChatMessageData;
const call = () => `c${++n}`;
/** an assistant turn that calls a tool, and the tool's answer of `chars` characters */
function step(chars: number): ApiChatMessageData[] {
	const id = call();

	return [msg('assistant', 35, { tool_calls: [{ function: { arguments: '{}', name: 'read_file' }, id, type: 'function' }] }), msg('tool', chars, { tool_call_id: id })];
}
const run = (steps: number, chars: number) => [msg('system', 350), msg('user', 350), ...Array.from({ length: steps }, () => step(chars)).flat()];

describe('chooseCut', () => {
	it('keeps the newest steps and never starts the kept part with a tool result', () => {
		const messages = run(10, 3 * K); // 20 messages after system+user, each tool result ~3000 tokens
		const cut = chooseCut(messages, 1, 7000);

		expect(cut).not.toBeNull();
		expect(messages[cut as number].role).not.toBe('tool');
		expect(toolCallsArePaired(messages.slice(cut as number)) || messages[cut as number].role === 'assistant').toBe(true);
		expect(messages.length - (cut as number)).toBeLessThanOrEqual(5); // about the newest two steps
	});

	it('moves the cut back when it would land on a tool result', () => {
		const messages = run(4, 3 * K);

		for (let keep = 500; keep < 12000; keep += 500) {
			const cut = chooseCut(messages, 1, keep);

			if (cut !== null) expect(messages[cut].role).not.toBe('tool');
		}
	});

	it('always keeps the newest step, even when the budget is smaller than one result', () => {
		const messages = run(6, 3 * K);

		for (const keep of [0, 1, 100, 2999]) {
			const cut = chooseCut(messages, 1, keep) as number;

			expect(cut).toBeLessThan(messages.length);
			expect(messages.length - cut).toBeGreaterThanOrEqual(2); // the last call and its result
			expect(messages[cut].role).toBe('assistant');
			expect(toolCallsArePaired(messages.slice(cut)) || messages[cut].role === 'assistant').toBe(true);
		}
	});

	it('returns null when there is too little before the cut to be worth a summary', () => {
		expect(chooseCut(run(3, 100), 1, 500)).toBeNull();
		expect(chooseCut([msg('system', 10), msg('user', 10)], 1, 100)).toBeNull();
	});
});

describe('applyState', () => {
	it('puts the summary right after the system messages and keeps everything after the cut', () => {
		const messages = run(6, 3 * K);
		const out = applyState(messages, { replacedUpTo: 8, summary: 'WHAT WAS DONE' });

		expect(out[0].role).toBe('system');
		expect(out[1].role).toBe('user');
		expect(out[1].content).toContain(SUMMARY_NOTE);
		expect(out[1].content).toContain('WHAT WAS DONE');
		expect(out.slice(2)).toEqual(messages.slice(8));
		expect(applyState(messages, undefined)).toBe(messages);
	});

	it('keeps every tool call paired with its result', () => {
		const messages = run(8, 3 * K);
		const cut = chooseCut(messages, 1, 7000) as number;

		expect(toolCallsArePaired(applyState(messages, { replacedUpTo: cut, summary: 's' }))).toBe(true);
		expect(toolCallsArePaired(messages.slice(3))).toBe(false); // the control: a cut inside a step would be refused by the server
	});
});

function compactor(overrides: Partial<ConstructorParameters<typeof MidRunCompactor>[0]> = {}) {
	const calls: ApiChatMessageData[][] = [];
	const events: string[] = [];
	const c = new MidRunCompactor({
		enabled: () => true,
		extraTokens: () => 1000,
		onEvent: (kind: string) => events.push(kind),
		summarize: async (messages) => (calls.push(messages), 'THE SUMMARY'),
		windowTokens: () => 30000, // the limit is 21,000
		...overrides
	});

	return { c, calls, events };
}

describe('MidRunCompactor', () => {
	it('leaves a run alone while it fits', async () => {
		const { c, calls } = compactor();
		const messages = run(3, 3 * K);

		expect(await c.prepare('chat', messages)).toBe(messages);
		expect(calls).toHaveLength(0);
	});

	it('summarizes the old part when the run passes 70% of the window, and keeps the newest steps', async () => {
		const { c, calls, events } = compactor();
		const messages = run(12, 3 * K); // ~36,000 tokens
		const out = await c.prepare('chat', messages);

		expect(calls).toHaveLength(1);
		expect(calls[0].every((m) => m.role !== 'system')).toBe(true); // the system messages are not summarized
		expect(out.length).toBeLessThan(messages.length);
		expect(out[0].role).toBe('system');
		expect(out[1].content).toContain('THE SUMMARY');
		expect(out.at(-1)).toBe(messages.at(-1)); // the newest message is untouched
		expect(toolCallsArePaired(out)).toBe(true);
		expect(events).toEqual(['compaction.midrun_start', 'compaction.midrun_ok']);
	});

	it('reuses the summary on the next calls of the run without summarizing again, and the start stays identical', async () => {
		const { c, calls } = compactor();
		const messages = run(12, 3 * K);
		const first = await c.prepare('chat', messages);
		const grown = [...messages, ...step(500)]; // the run goes on a little
		const second = await c.prepare('chat', grown);

		expect(calls).toHaveLength(1);
		expect(second.slice(0, first.length)).toEqual(first); // same prefix: the server's cache is still valid
		expect(second.length).toBe(first.length + 2);
	});

	it('summarizes again, together with the earlier summary, when the run fills the window a second time', async () => {
		const { c, calls } = compactor();
		let messages = run(12, 3 * K);

		await c.prepare('chat', messages);
		messages = [...messages, ...Array.from({ length: 8 }, () => step(3 * K)).flat()];
		const out = await c.prepare('chat', messages);

		expect(calls).toHaveLength(2);
		expect(calls[1][0].content).toContain('THE SUMMARY'); // the first summary goes into the second one
		expect(toolCallsArePaired(out)).toBe(true);
	});

	it('does nothing when it is switched off, the window is unknown, or there is nothing worth summarizing', async () => {
		const big = run(12, 3 * K);

		for (const deps of [{ enabled: () => false }, { windowTokens: () => null }, { windowTokens: () => 1_000_000 }]) {
			const { c, calls } = compactor(deps);

			expect(await c.prepare('chat', big)).toBe(big);
			expect(calls).toHaveLength(0);
		}
	});

	it('sends the messages as they were when the summary cannot be written', async () => {
		const { c, events } = compactor({ summarize: async () => { throw new Error('model busy'); } });
		const messages = run(12, 3 * K);

		expect(await c.prepare('chat', messages)).toBe(messages);
		expect(events).toEqual(['compaction.midrun_start', 'compaction.midrun_failed']);
		const empty = compactor({ summarize: async () => '   ' });

		expect(await empty.c.prepare('chat', messages)).toBe(messages);
	});

	it('forgets a run when a new one starts and keeps chats apart', async () => {
		const { c, calls } = compactor();
		const messages = run(12, 3 * K);

		await c.prepare('chat-a', messages);
		const other = await c.prepare('chat-b', messages);

		expect(calls).toHaveLength(2); // chat-b had no summary of its own
		expect(other[1].content).toContain('THE SUMMARY');
		c.reset('chat-a');
		expect(await c.prepare('chat-a', run(2, 100))).toHaveLength(run(2, 100).length); // nothing reapplied
	});
});

describe('leadingSystemCount', () => {
	it('counts only the system messages at the start', () => {
		expect(leadingSystemCount([msg('system', 1), msg('system', 1), msg('user', 1), msg('system', 1)])).toBe(2);
		expect(leadingSystemCount([msg('user', 1)])).toBe(0);
	});
});
