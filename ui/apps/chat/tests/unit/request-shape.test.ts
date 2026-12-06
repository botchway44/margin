import { MessageRole } from '#lib/enums/index.ts';
import type { ApiChatMessageData } from '#lib/types/index.ts';
import { endsWithTwoAssistants, repairTrailingAssistants } from '#lib/utils/request-shape.ts';
import { describe, expect, it } from 'vitest';

const m = (role: string, content: string, extra: object = {}) => ({ role, content, ...extra }) as unknown as ApiChatMessageData;
const roles = (list: ApiChatMessageData[]) => list.map((x) => x.role);

describe('repairTrailingAssistants', () => {
	it('leaves a normal request alone (same array)', () => {
		const list = [m('system', 's'), m('user', 'hi'), m('assistant', 'hello'), m('user', 'more')];

		expect(repairTrailingAssistants(list)).toBe(list);
		const prefill = [m('user', 'hi'), m('assistant', 'hello')]; // the warm-up shape: ends in one assistant

		expect(repairTrailingAssistants(prefill)).toBe(prefill);
	});

	it('drops an empty assistant placeholder after a finished answer', () => {
		const list = [m('user', 'hi'), m('assistant', 'the answer'), m('assistant', '')];
		const out = repairTrailingAssistants(list);

		expect(roles(out)).toEqual(['user', 'assistant']);
		expect(out[1].content).toBe('the answer');
		expect(endsWithTwoAssistants(list)).toBe(true);
		expect(endsWithTwoAssistants(out)).toBe(false);
	});

	it('joins two assistant messages with text at the end into one', () => {
		const out = repairTrailingAssistants([m('user', 'hi'), m('assistant', 'part one'), m('assistant', 'part two')]);

		expect(roles(out)).toEqual(['user', 'assistant']);
		expect(out[1].content).toBe('part one\n\npart two');
	});

	const call = [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{}' } }];
	const result = (id: string) => m('tool', 'ok', { tool_call_id: id });

	it('keeps an assistant message with tool calls when its results follow it', () => {
		const list = [m('user', 'hi'), m('assistant', '', { tool_calls: call }), result('c1')];

		expect(repairTrailingAssistants(list)).toBe(list);
		const middle = [m('user', 'hi'), m('assistant', 'text', { tool_calls: call }), result('c1'), m('assistant', 'done')];

		expect(repairTrailingAssistants(middle)).toBe(middle);
	});

	it('drops a last assistant message whose tool calls have no results: the server refuses to continue it', () => {
		// proved against the real server: "Cannot continue an assistant message that contains tool calls."
		// (the shape of the failed warm-up in the run log: ... tool, assistant(tool_calls), the run stopped there)
		const stopped = [m('user', 'hi'), m('assistant', '', { tool_calls: call }), result('c1'), m('assistant', '', { tool_calls: [{ ...call[0], id: 'c2' }] })];

		expect(roles(repairTrailingAssistants(stopped))).toEqual(['user', 'assistant', 'tool']);
		expect(roles(repairTrailingAssistants([m('user', 'hi'), m('assistant', 'let me look', { tool_calls: call })]))).toEqual(['user']);
		// with an empty placeholder after it as well
		expect(roles(repairTrailingAssistants([m('user', 'hi'), m('assistant', 'x', { tool_calls: call }), m('assistant', '')]))).toEqual(['user']);
	});

	it('then joins what is left: a text answer before the dropped call stays as the last message', () => {
		const out = repairTrailingAssistants([m('user', 'hi'), m('assistant', 'text'), m('assistant', '', { tool_calls: call })]);

		expect(roles(out)).toEqual(['user', 'assistant']);
		expect(out[1].content).toBe('text');
	});

	it('does not touch assistant pairs in the middle, only at the end', () => {
		const list = [m('user', 'a'), m('assistant', 'x'), m('assistant', 'y'), m('user', 'b')];

		expect(repairTrailingAssistants(list)).toBe(list);
	});

	it('handles several empty placeholders and keeps a lone message', () => {
		expect(roles(repairTrailingAssistants([m('user', 'q'), m('assistant', 'a'), m('assistant', ''), m('assistant', '  ')]))).toEqual(['user', 'assistant']);
		const only = [m('assistant', '')];

		expect(repairTrailingAssistants(only)).toBe(only);
	});

	it('does not change its input', () => {
		const list = [m('user', 'hi'), m('assistant', 'a'), m('assistant', 'b')];
		const copy = JSON.stringify(list);

		repairTrailingAssistants(list);
		expect(JSON.stringify(list)).toBe(copy);
	});
});
