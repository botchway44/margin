import { describeError, StoreError } from '#lib/services/store-error.ts';
import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';

/**
 * One Memory page's data as a rune: `view` is loading (skeleton, first load only) | ready | error (after 15 s or a failed read, with Retry);
 * `missing` is a 404 (the chat, part or note is gone, which is an answer, not a failure). Call `load()` when the page opens.
 */
export function createMemoryLoad<T>(fetcher: () => Promise<T>) {
	let data = $state<T | null>(null);
	let failed = $state(false);
	let missing = $state(false);
	let message = $state('');

	const gate = createLoadGate(() => ({
		count: data === null ? 0 : 1,
		failed,
		loaded: data !== null || missing
	}));

	async function load(): Promise<void> {
		try {
			data = await fetcher();
			failed = false;
			missing = false;
		} catch (error) {
			if (error instanceof StoreError && error.status === 404) {
				missing = true;
				failed = false;
			} else {
				failed = true;
				message = describeError(error);
			}
		}
	}

	return {
		get data() {
			return data;
		},
		load,
		get message() {
			return message;
		},
		get missing() {
			return missing;
		},
		retry: () => gate.retry(load),
		/** a copy the page edited or replaced itself (the editor after a save) */
		set(next: T) {
			data = next;
		},
		get view() {
			return gate.view;
		}
	};
}
