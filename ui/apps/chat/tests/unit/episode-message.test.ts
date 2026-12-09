import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveEpisode, toEpisodeMessage } from '#lib/services/episodes.ts';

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

describe('the ledger the store sends back', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('sends the message id and time so a ledger line can point at its tool message', () => {
		expect(toEpisodeMessage({ role: 'tool', toolCallId: 'c1', id: 'm9', timestamp: 5 }, 'r')).toEqual({
			content: 'r', id: 'm9', role: 'tool', timestamp: 5, toolCallId: 'c1'
		});
	});

	it('resolves with the ledger text, and with nothing when the save fails (a stubbed fetch, never the real store)', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ ledger: '1. read_file a -> ok: a, 1 lines' }), ok: true }));
		expect(await saveEpisode('c', 't', 1, [], 's')).toBe('1. read_file a -> ok: a, 1 lines');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({}), ok: true }));
		expect(await saveEpisode('c', 't', 1, [], 's')).toBe('');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }));
		expect(await saveEpisode('c', 't', 1, [], 's')).toBe('');
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
		expect(await saveEpisode('c', 't', 1, [], 's')).toBe('');
	});
});
