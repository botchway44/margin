import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoadGateMachine, SKELETON_MIN_MS } from '#lib/utils/load-gate.ts';
import { LOAD_TIMEOUT_MS } from '#lib/utils/store-timeout.ts';
import type { LoadState } from '#lib/utils/load-state.ts';

const waiting = { count: 0, failed: false, loaded: false };
const empty = { count: 0, failed: false, loaded: true };
const rows = (n: number) => ({ count: n, failed: false, loaded: true });

function gate(first = waiting) {
	const seen: LoadState[] = [];
	const machine = new LoadGateMachine({ first, onView: (view) => seen.push(view) });

	return { machine, seen, view: () => seen[seen.length - 1] };
}

describe('the load gate: loading -> loaded | empty | error', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('starts on the skeleton when nothing is held yet', () => {
		expect(gate().machine.view).toBe('loading');
	});

	it('never shows the skeleton when data is already held (cached): content at once, refresh quietly', () => {
		const g = gate(rows(3));

		expect(g.machine.view).toBe('ready');
		g.machine.update({ count: 3, failed: false, loaded: true });
		expect(g.machine.view).toBe('ready');
		expect(g.seen).not.toContain('loading');
	});

	it('never says empty before the first answer', () => {
		const g = gate();

		g.machine.update(waiting);
		expect(g.seen).not.toContain('empty');
		expect(g.machine.view).toBe('loading');
	});

	it('keeps the skeleton for a minimum time even when the answer is instant (no flicker)', () => {
		const g = gate();

		vi.advanceTimersByTime(10);
		g.machine.update(rows(2));
		expect(g.machine.view).toBe('loading');
		vi.advanceTimersByTime(SKELETON_MIN_MS - 11);
		expect(g.machine.view).toBe('loading');
		vi.advanceTimersByTime(2);
		expect(g.machine.view).toBe('ready');
	});

	it('does not delay content when the skeleton has already been up longer than the minimum', () => {
		const g = gate();

		vi.advanceTimersByTime(SKELETON_MIN_MS + 500);
		g.machine.update(rows(2));
		expect(g.machine.view).toBe('ready');
	});

	it('goes loading -> empty (after the minimum) when the answer is an empty list', () => {
		const g = gate();

		g.machine.update(empty);
		expect(g.machine.view).toBe('loading');
		vi.advanceTimersByTime(SKELETON_MIN_MS);
		expect(g.machine.view).toBe('empty');
	});

	it('uses the newest answer when the minimum ends (a later update wins over the deferred one)', () => {
		const g = gate();

		g.machine.update(empty);
		g.machine.update(rows(4));
		vi.advanceTimersByTime(SKELETON_MIN_MS);
		expect(g.machine.view).toBe('ready');
	});

	it('shows an error when the store fails and nothing is held', () => {
		const g = gate();

		vi.advanceTimersByTime(SKELETON_MIN_MS);
		g.machine.update({ count: 0, failed: true, loaded: false });
		expect(g.machine.view).toBe('error');
	});

	it('gives up after 15 s of waiting: error, not a skeleton for ever', () => {
		const g = gate();

		vi.advanceTimersByTime(LOAD_TIMEOUT_MS - 1);
		expect(g.machine.view).toBe('loading');
		vi.advanceTimersByTime(2);
		expect(g.machine.view).toBe('error');
		expect(LOAD_TIMEOUT_MS).toBe(15000);
	});

	it('an answer inside the 15 s cancels the timeout', () => {
		const g = gate();

		vi.advanceTimersByTime(1000);
		g.machine.update(rows(1));
		vi.advanceTimersByTime(LOAD_TIMEOUT_MS * 2);
		expect(g.machine.view).toBe('ready');
	});

	it('a late answer after the timeout replaces the error with the content', () => {
		const g = gate();

		vi.advanceTimersByTime(LOAD_TIMEOUT_MS + 1);
		g.machine.update(rows(2));
		expect(g.machine.view).toBe('ready');
	});

	it('Retry shows the skeleton again until the new answer, and the 15 s starts over', () => {
		const g = gate();

		vi.advanceTimersByTime(LOAD_TIMEOUT_MS + 1);
		expect(g.machine.view).toBe('error');
		g.machine.retrying(true);
		expect(g.machine.view).toBe('loading');
		vi.advanceTimersByTime(LOAD_TIMEOUT_MS - 1);
		expect(g.machine.view).toBe('loading');
		g.machine.retrying(false);
		g.machine.update(rows(1));
		vi.advanceTimersByTime(SKELETON_MIN_MS);
		expect(g.machine.view).toBe('ready');
	});

	it('a failed retry ends in the error again', () => {
		const g = gate();

		vi.advanceTimersByTime(LOAD_TIMEOUT_MS + 1);
		g.machine.retrying(true);
		vi.advanceTimersByTime(SKELETON_MIN_MS);
		g.machine.retrying(false);
		g.machine.update({ count: 0, failed: true, loaded: false });
		expect(g.machine.view).toBe('error');
	});

	it('stops its timers when disposed', () => {
		const g = gate();

		g.machine.dispose();
		vi.advanceTimersByTime(LOAD_TIMEOUT_MS * 2);
		expect(g.machine.view).toBe('loading');
	});
});
