import { type GateInput, LoadGateMachine } from '#lib/utils/load-gate.ts';
import type { LoadState } from '#lib/utils/load-state.ts';
import { untrack } from 'svelte';

/**
 * What a screen shows while it waits on the store, as a rune: call it while a component is set up, pass what the screen knows
 * (`loaded`, `failed`, how many items it holds). `view` is 'loading' (skeleton) | 'ready' | 'empty' | 'error'. First load only,
 * a minimum display, a 15 s timeout into the error: see `LoadGateMachine`.
 */
export function createLoadGate(input: () => GateInput) {
	const machine = new LoadGateMachine({ first: untrack(input), onView: (next) => (view = next) });

	let view = $state<LoadState>(machine.view);

	$effect(() => {
		machine.update(input());
	});
	$effect(() => () => machine.dispose());

	return {
		/** Retry: the skeleton again until `work` settles (and the screen's own flags say what came back). */
		async retry(work: () => Promise<unknown> | void): Promise<void> {
			machine.retrying(true);

			try {
				await work();
			} catch {
				// the screen's own `failed` flag carries the failure; the gate only needs to know the attempt ended
			} finally {
				machine.retrying(false);
				machine.update(untrack(input));
			}
		},
		get view(): LoadState {
			return view;
		}
	};
}
