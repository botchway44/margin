<script lang="ts">
	/** The generic slot under a tool block: shows the card of the first result action that recognises the result text. Names no connector. */
	import { resultActionFor } from './result-actions.ts';

	let { result, toolName }: { result: string | undefined; toolName?: string } = $props();

	const action = $derived(resultActionFor(result, toolName));
</script>

{#if action}
	<action.component {result} {toolName} />
{/if}
