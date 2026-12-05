/**
 * The tutor notes (rules + progress) kept by the chatstore server, fetched once per page load.
 *
 * They go into the system message of every request. The text is read once and then held, so it is
 * identical from one request to the next: that keeps the start of the prompt the same, which is
 * what lets the model server reuse its cache. Changing the notes takes effect after a page reload.
 */
import { STORE_URL } from './remote-db';

let loaded: Promise<void> | null = null;
let text = '';

/** Resolves once the notes are loaded. A failed load is retried on the next call. */
export function ensureLearningMemory(): Promise<void> {
	loaded ??= fetch(`${STORE_URL}/api/memory`)
		.then(async (response) => {
			if (!response.ok) throw new Error(`chat store said ${response.status}`);

			const body = (await response.json()) as { text?: string };

			text = typeof body.text === 'string' ? body.text : '';
		})
		.catch((error) => {
			console.warn('Learning notes not loaded:', error);
			loaded = null;
		});

	return loaded;
}

/** The notes as text for the system message, empty if there are none or they are not loaded. */
export function learningMemoryText(): string {
	return text;
}
