/**
 * What a list shows while its data comes: skeletons until the FIRST answer, an error when the store cannot be reached
 * (and nothing is held yet), the empty message only after loading finished with nothing. Later refreshes never go back
 * to loading, so the content does not flash.
 */
export type LoadState = 'loading' | 'error' | 'empty' | 'ready';

export function loadState({ count, failed, loaded }: { loaded: boolean; failed: boolean; count: number }): LoadState {
	if (count > 0) return 'ready'; // what we hold is shown, even if the last refresh failed

	if (failed) return 'error';

	if (!loaded) return 'loading';

	return 'empty';
}
