<script lang="ts">
	/**
	 * A job's instructions, collapsed to about six lines with a toggle when they are longer. The text is the whole of what the job will
	 * do (the same text the approval covers), so reading it is one click away wherever Approve is.
	 */
	import { needsCollapse } from '#lib/utils/schedule-label.ts';

	let { label = 'Show all', testid = 'instructions-text', text }: { label?: string; testid?: string; text: string } = $props();

	let open = $state(false);
	const long = $derived(needsCollapse(text));
</script>

<div>
	<p class="whitespace-pre-wrap text-body-sm break-words text-muted-foreground {long && !open ? 'line-clamp-6' : ''}" data-expanded={open} data-testid={testid}>{text}</p>

	{#if long}
		<button class="mt-1 min-h-11 text-body-sm underline underline-offset-2 md:min-h-0" data-testid="{testid}-toggle" onclick={() => (open = !open)} type="button">{open ? 'Show less' : label}</button>
	{/if}
</div>
