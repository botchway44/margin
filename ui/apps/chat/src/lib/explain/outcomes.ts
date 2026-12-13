// One test-and-repair result per page for the whole session: scrolling or re-rendering a message must not test the page
// again, and above all must not ask the model for a repair again. Keyed by a short hash (a page can be 40 000 characters),
// at most MAX entries; the oldest is dropped first.
import type { Settled } from './settle.ts';

const MAX = 200;
const outcomes = new Map<string, Promise<Settled>>();

/** A 32-bit FNV-1a hash of the text plus its length: the same page gives the same key. */
export function pageKey(source: string): string {
	let h = 0x811c9dc5;

	for (let i = 0; i < source.length; i++) {
		h ^= source.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}

	return `${h.toString(16)}-${source.length}`;
}

export function outcomeFor(key: string, start: () => Promise<Settled>): Promise<Settled> {
	const held = outcomes.get(key);

	if (held) return held;

	const started = start();

	outcomes.set(key, started);

	if (outcomes.size > MAX) outcomes.delete(outcomes.keys().next().value ?? '');

	return started;
}

/** Drops a result so the page is tested (and repaired) again: the person pressed Try again or Redraw. */
export function forgetOutcome(key: string): void {
	outcomes.delete(key);
}
