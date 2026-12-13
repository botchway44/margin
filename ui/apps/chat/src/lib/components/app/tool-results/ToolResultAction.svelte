<script lang="ts">
	/** The generic slot under a tool block: shows the card of the first result action that recognises the result text. Names no connector. */
	import { resultActionFor } from './result-actions.ts';

	let { result }: { result: string | undefined } = $props();

	const action = $derived(resultActionFor(result));
</script>

{#if action}
	<action.component {result} />
{/if}
