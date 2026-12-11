<script lang="ts">
	/** The stacked bar: one segment per row of the list, in the same order and the same colour, and a tick where the chat compacts by itself. */
	import { ROW_STYLE } from './context-parts.ts';
	import type { BreakdownRow } from '#lib/utils/context-breakdown.ts';

	interface Props {
		rows: BreakdownRow[];
		total: number;
		/** Where the chat compacts by itself, as a share of the window (0 to 1), or null when Off. */
		autoAt: number | null;
	}

	let { autoAt, rows, total }: Props = $props();
</script>

<div class="relative" data-testid="context-bar">
	<div aria-label="How the context window is used, part by part" class="flex h-3 w-full gap-px overflow-hidden rounded-full bg-muted" role="img">
		{#each rows as row (row.key)}
			{#if row.tokens > 0 && row.key !== 'free'}
				<span style:width="{(row.tokens / total) * 100}%" class="h-full shrink-0 {ROW_STYLE[row.key].swatch}" data-testid="context-bar-{row.key}"></span>
			{/if}
		{/each}
	</div>

	{#if autoAt !== null}
		<span style:left="{autoAt * 100}%" aria-hidden="true" class="absolute -top-1 h-5 w-0.5 -translate-x-1/2 rounded-full bg-foreground" data-testid="context-bar-auto"></span>
	{/if}
</div>
