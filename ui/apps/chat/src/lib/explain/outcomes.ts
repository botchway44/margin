// One test-and-repair result per page text for the whole session: scrolling or re-rendering a message must not
// test the page again, and above all must not ask the model for a repair again.
import type { Settled } from './settle.ts';

const outcomes = new Map<string, Promise<Settled>>();

export function outcomeFor(source: string, start: () => Promise<Settled>): Promise<Settled> {
	const held = outcomes.get(source);

	if (held) return held;

	const started = start();

	outcomes.set(source, started);

	return started;
}
