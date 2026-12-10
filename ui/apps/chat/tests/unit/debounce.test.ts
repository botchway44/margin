import { debounce } from '#lib/utils/debounce.ts';
import { describe, expect, it, vi } from 'vitest';

describe('debounce', () => {
	it('returns a function', () => {
		const fn = vi.fn();
		const debounced = debounce(fn, 100);

		expect(typeof debounced).toBe('function');
	});

	it('does not call the function immediately', () => {
		vi.useFakeTimers();
		const fn = vi.fn();
		const debounced = debounce(fn, 100);

		debounced();
		expect(fn).not.toHaveBeenCalled();

		vi.useRealTimers();
	});

	it('calls the function after the specified delay', () => {
		vi.useFakeTimers();
		const fn = vi.fn();
		const debounced = debounce(fn, 200);

		debounced();
		vi.advanceTimersByTime(200);
		expect(fn).toHaveBeenCalledTimes(1);

		vi.useRealTimers();
	});

	it('does not call the function before the delay has elapsed', () => {
		vi.useFakeTimers();
		const fn = vi.fn();
		const debounced = debounce(fn, 300);

		debounced();
		vi.advanceTimersByTime(299);
		expect(fn).not.toHaveBeenCalled();

		vi.useRealTimers();
	});

	it('resets the timer on subsequent calls (trailing debounce)', () => {
		vi.useFakeTimers();
		const fn = vi.fn();
		const debounced = debounce(fn, 100);

		debounced();
		vi.advanceTimersByTime(50);
		debounced();
		vi.advanceTimersByTime(50);
		expect(fn).not.toHaveBeenCalled();

		vi.advanceTimersByTime(50);
		expect(fn).toHaveBeenCalledTimes(1);

		vi.useRealTimers();
	});

	it('passes the latest arguments to the debounced function', () => {
		vi.useFakeTimers();
		const fn = vi.fn();
		const debounced = debounce(fn, 100);

		debounced('first');
		debounced('second');
		debounced('third');
		vi.advanceTimersByTime(100);

		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn).toHaveBeenCalledWith('third');

		vi.useRealTimers();
	});

	it('can be called again after the delay has elapsed', () => {
		vi.useFakeTimers();
		const fn = vi.fn();
		const debounced = debounce(fn, 50);

		debounced();
		vi.advanceTimersByTime(50);
		expect(fn).toHaveBeenCalledTimes(1);

		debounced();
		vi.advanceTimersByTime(50);
		expect(fn).toHaveBeenCalledTimes(2);

		vi.useRealTimers();
	});

	it('handles a delay of 0 by deferring to the next tick', () => {
		vi.useFakeTimers();
		const fn = vi.fn();
		const debounced = debounce(fn, 0);

		debounced();
		expect(fn).not.toHaveBeenCalled();

		vi.advanceTimersByTime(0);
		expect(fn).toHaveBeenCalledTimes(1);

		vi.useRealTimers();
	});

	it('handles multiple rapid calls resulting in a single invocation', () => {
		vi.useFakeTimers();
		const fn = vi.fn();
		const debounced = debounce(fn, 100);

		for (let i = 0; i < 20; i++) {
			debounced();
		}
		vi.advanceTimersByTime(100);

		expect(fn).toHaveBeenCalledTimes(1);

		vi.useRealTimers();
	});

	it('passes multiple arguments correctly', () => {
		vi.useFakeTimers();
		const fn = vi.fn();
		const debounced = debounce(fn, 100);

		debounced(1, 'hello', true);
		vi.advanceTimersByTime(100);

		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn).toHaveBeenCalledWith(1, 'hello', true);

		vi.useRealTimers();
	});
});
