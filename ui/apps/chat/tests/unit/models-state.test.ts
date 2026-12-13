import { afterEach, describe, expect, it, vi } from 'vitest';
import { getModelsState, parseModelsState, setupReason, type ModelsState } from '#lib/services/models-state.service.ts';
import { modelsStateStore } from '#lib/stores/models-state.svelte.ts';

// C-333 S1: the page never decides "no usable model" itself. The store says (GET /api/models/state); these tests read what the page does with each answer.
const answer = (state: ModelsState['state'], gaveUp = false): ModelsState => ({ gaveUp, state, words: state === 'ok' ? '' : 'a sentence' });

describe('which store states ask the person to set up a model', () => {
	it('no model and a missing file always do', () => {
		expect(setupReason(answer('no-model'))).toBe('no-model');
		expect(setupReason(answer('missing-file'))).toBe('missing-file');
	});

	it('down does only after Margin has stopped retrying (B8), never while it is still trying', () => {
		expect(setupReason(answer('down', false))).toBeNull();
		expect(setupReason(answer('down', true))).toBe('down');
	});

	it('ok, loading and failing never do: Home keeps its own Restart line for failing (C-172)', () => {
		for (const state of ['ok', 'loading', 'failing'] as const) expect(setupReason(answer(state, true))).toBeNull();
	});

	it('an unknown answer (the store cannot be reached, or is older) asks for nothing', () => {
		expect(setupReason(null)).toBeNull();
	});
});

describe('reading the store body', () => {
	it('takes the six states and the sentence', () => {
		expect(parseModelsState({ gaveUp: true, state: 'down', words: 'The chat model will not start.' })).toEqual({ gaveUp: true, state: 'down', words: 'The chat model will not start.' });
		expect(parseModelsState({ state: 'ok' })).toEqual({ gaveUp: false, state: 'ok', words: '' });
	});

	it('refuses anything that is not one of the six states', () => {
		expect(parseModelsState(null)).toBeNull();
		expect(parseModelsState({})).toBeNull();
		expect(parseModelsState({ state: 'broken' })).toBeNull();
	});
});

describe('the store poll', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('an unreachable store is no answer (null), never a made-up state', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
		expect(await getModelsState()).toBeNull();
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 404 })));
		expect(await getModelsState()).toBeNull();
	});

	it('keeps the last answer when a look is missed, polls once however many screens are open, and stops with the last one', async () => {
		vi.useFakeTimers();
		const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ gaveUp: false, state: 'no-model', words: 'Margin has no model to chat with yet.' })));

		vi.stubGlobal('fetch', fetcher);
		modelsStateStore.start();
		modelsStateStore.start(); // a second screen: still one poll
		await vi.advanceTimersByTimeAsync(10);
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(modelsStateStore.reason).toBe('no-model');
		fetcher.mockRejectedValue(new TypeError('offline'));
		await vi.advanceTimersByTimeAsync(5_000);
		expect(fetcher).toHaveBeenCalledTimes(2);
		expect(modelsStateStore.reason).toBe('no-model'); // a missed look does not flicker the notice away
		modelsStateStore.stop();
		await vi.advanceTimersByTimeAsync(5_000);
		expect(fetcher).toHaveBeenCalledTimes(3); // one screen is still open
		modelsStateStore.stop();
		await vi.advanceTimersByTimeAsync(20_000);
		expect(fetcher).toHaveBeenCalledTimes(3); // nobody is looking: no more requests
	});
});
