import { describe, expect, it } from 'vitest';
import { toEpisodeMessage } from '#lib/services/episodes.ts';

describe('toEpisodeMessage', () => {
	it('keeps the call ids the store needs to know whose output a tool result is', () => {
		const calls = JSON.stringify([{ id: 'c1', type: 'function', function: { name: 'any_tool', arguments: '{}' } }]);

		expect(toEpisodeMessage({ role: 'assistant', toolCalls: calls }, 'looking')).toEqual({ content: 'looking', role: 'assistant', toolCalls: calls });
		expect(toEpisodeMessage({ role: 'tool', toolCallId: 'c1' }, 'result')).toEqual({ content: 'result', role: 'tool', toolCallId: 'c1' });
	});

	it('adds nothing for a plain message', () => {
		expect(toEpisodeMessage({ role: 'user', toolCalls: '', toolCallId: undefined }, 'hi')).toEqual({ content: 'hi', role: 'user' });
	});
});
