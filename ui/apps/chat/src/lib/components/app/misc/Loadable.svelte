<script lang="ts">
	/**
	 * THE wrapper for anything that waits on the chat store or the model. Pass what the screen knows (`state`) and the skeleton shaped
	 * like the content; it shows the skeleton on the FIRST load only (cached content shows at once and refreshes quietly), holds it for
	 * a minimum so it never flickers, says "empty" only after loading finished, and after 15 s gives up into the shared error with a
	 * Retry. Every screen that loads uses this (or `createLoadGate` where it has no wrapper to put around the content).
	 */
	import LoadError from './LoadError.svelte';
	import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';
	import type { GateInput } from '#lib/utils/load-gate.ts';
	import type { Snippet } from 'svelte';

	interface Props {
		state: GateInput;
		/** reads the data again; the skeleton shows until it settles */
		onretry: () => Promise<unknown> | void;
		/** the skeleton, in the shape of the content (same heights, so nothing jumps) */
		skeleton: Snippet;
		/** shown after loading finished with nothing; without it the content decides how to look empty */
		empty?: Snippet;
		children: Snippet;
		/** what could not be read, in plain words ("the updates") */
		what?: string;
		testid: string;
		back?: boolean;
	}

	let { back = true, children, empty, onretry, skeleton, state, testid, what = 'this' }: Props = $props();

	const gate = createLoadGate(() => state);
</script>

{#if gate.view === 'loading'}
	<div aria-busy="true" data-testid="{testid}-loading">{@render skeleton()}</div>
{:else if gate.view === 'error'}
	<LoadError {back} onretry={() => gate.retry(onretry)} {testid} {what} />
{:else if gate.view === 'empty' && empty}
	{@render empty()}
{:else}
	{@render children()}
{/if}
