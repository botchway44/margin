import { ChatActivityStore } from '#lib/stores/chat/activity.svelte.ts';
import { replyStatus, type ReplyStatusInput } from '#lib/utils/reply-status.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// C-363: the line a live reply shows while it waits. One row per state of the table in docs/plans/chat-status-line.md.
const idle: ReplyStatusInput = {
	generating: false,
	isScheduledRun: false,
	modelLoadText: null,
	promptPercent: null,
	turn: 1
};

describe('replyStatus', () => {
	it('says it is waiting for the model when nothing is known yet', () => {
		expect(replyStatus(idle)).toEqual({ kind: 'waiting', words: 'Waiting for the model' });
	});

	it('shows the model load line, and it beats prompt progress', () => {
		const status = replyStatus({
			...idle,
			modelLoadText: 'Loading weights 40%',
			promptPercent: 80
		});

		expect(status).toEqual({ kind: 'loading-model', words: 'Loading weights 40%' });
	});

	it('reads your message on the first turn, and the results on a later one', () => {
		expect(replyStatus({ ...idle, promptPercent: 40, turn: 0 }).words).toBe(
			'Reading your message 40%'
		);
		expect(replyStatus({ ...idle, promptPercent: 40, turn: 1 }).words).toBe(
			'Reading your message 40%'
		);
		expect(replyStatus({ ...idle, promptPercent: 40, turn: 3 })).toEqual({
			kind: 'reading',
			words: 'Reading the results 40%'
		});
	});

	it('keeps 0 percent as progress, not as no progress', () => {
		expect(replyStatus({ ...idle, promptPercent: 0 }).kind).toBe('reading');
	});

	it('has no words while the server is writing the reply', () => {
		expect(replyStatus({ ...idle, generating: true })).toEqual({ kind: 'generating', words: '' });
	});

	it('keeps the fixed line for a scheduled run, below load and progress', () => {
		expect(replyStatus({ ...idle, isScheduledRun: true })).toEqual({
			kind: 'scheduled',
			words: 'Working on it...'
		});
		expect(replyStatus({ ...idle, isScheduledRun: true, promptPercent: 10 }).kind).toBe('reading');
	});
});

describe('ChatActivityStore request clock', () => {
	let store: ChatActivityStore;

	beforeEach(() => {
		vi.useFakeTimers();
		store = new ChatActivityStore();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('has no start before a request leaves', () => {
		expect(store.requestStartedAt('a')).toBeNull();
	});

	it('markRequest sets the start and a second call resets it', () => {
		vi.setSystemTime(1_000);
		store.markRequest('a');
		expect(store.requestStartedAt('a')).toBe(1_000);

		vi.setSystemTime(9_000);
		store.markRequest('a');
		expect(store.requestStartedAt('a')).toBe(9_000);
		expect(store.requestStartedAt('b')).toBeNull();
	});

	it('requestDone and localEnded clear it', () => {
		store.markRequest('a');
		store.requestDone('a');
		expect(store.requestStartedAt('a')).toBeNull();

		store.markRequest('a');
		store.localEnded('a');
		expect(store.requestStartedAt('a')).toBeNull();
	});
});
