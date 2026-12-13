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

	it('down does only when the DESKTOP says its watchdog gave up: the store countdown alone (gaveUp) never does, so a model stopped on purpose never asks', () => {
		expect(setupReason(answer('down', false))).toBeNull();
		expect(setupReason(answer('down', true))).toBeNull(); // the store's own retry countdown also runs for a model the person stopped
		expect(setupReason(answer('down', true), false)).toBeNull();
		expect(setupReason(answer('down', false), true)).toBe('down');
	});

	it('ok, loading and failing never do: Home keeps its own Restart line for failing (C-172)', () => {
		for (const state of ['ok', 'loading', 'failing'] as const) expect(setupReason(answer(state, true), true)).toBeNull();
	});

	it('an unknown answer (the store cannot be reached, or is older) asks for nothing', () => {
		expect(setupReason(null)).toBeNull();
		expect(setupReason(null, true)).toBeNull();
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
		modelsStateStore.reset();
	});

	const downBody = () => new Response(JSON.stringify({ gaveUp: true, state: 'down', words: 'The chat model will not start.' }));

	it('a model stopped on purpose (the store counts down, the desktop says no) never asks, however long it stays down', async () => {
		vi.useFakeTimers();
		vi.stubGlobal('window', { desktop: { models: { gaveUp: vi.fn().mockResolvedValue({ gaveUp: false }), openChooser: vi.fn() } } });
		vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => downBody()));
		modelsStateStore.start();
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		expect(modelsStateStore.current?.state).toBe('down');
		expect(modelsStateStore.reason).toBeNull();
		modelsStateStore.stop();
	});

	it('the desktop watchdog gave up on a model that is wanted: it asks, and when the model answers again it stops asking', async () => {
		vi.useFakeTimers();
		const gaveUp = vi.fn().mockResolvedValue({ gaveUp: true });

		vi.stubGlobal('window', { desktop: { models: { gaveUp, openChooser: vi.fn() } } });
		const fetcher = vi.fn().mockImplementation(async () => downBody());

		vi.stubGlobal('fetch', fetcher);
		modelsStateStore.start();
		await vi.advanceTimersByTimeAsync(10);
		expect(modelsStateStore.reason).toBe('down');
		fetcher.mockImplementation(async () => new Response(JSON.stringify({ gaveUp: false, state: 'ok', words: '' })));
		await vi.advanceTimersByTimeAsync(5_000);
		expect(modelsStateStore.reason).toBeNull();
		modelsStateStore.stop();
	});

	it('a plain browser has no desktop to ask: down never shows the notice', async () => {
		vi.useFakeTimers();
		vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => downBody()));
		modelsStateStore.start();
		await vi.advanceTimersByTimeAsync(10);
		expect(modelsStateStore.current?.state).toBe('down');
		expect(modelsStateStore.reason).toBeNull();
		modelsStateStore.stop();
	});

	it('stop() then start() while a look is in flight leaves ONE loop, not two', async () => {
		vi.useFakeTimers();
		let release: (r: Response) => void = () => {};
		const body = JSON.stringify({ gaveUp: false, state: 'ok', words: '' });
		const fetcher = vi.fn().mockImplementationOnce(() => new Promise<Response>((resolve) => (release = resolve))).mockImplementation(async () => new Response(body));

		vi.stubGlobal('fetch', fetcher);
		modelsStateStore.start(); // look 1 is in flight
		modelsStateStore.stop();
		modelsStateStore.start(); // look 2 starts at once
		await vi.advanceTimersByTimeAsync(10);
		release(new Response(body)); // look 1 finishes after the restart
		await vi.advanceTimersByTimeAsync(10);
		const before = fetcher.mock.calls.length;

		await vi.advanceTimersByTimeAsync(5_000 * 4);
		expect(fetcher.mock.calls.length - before).toBe(4); // one look per poll, not two
		modelsStateStore.stop();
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
