<script lang="ts">
	/** One row of the list: a swatch, the name (and at most one short line), tokens and percent. It is plain: a row with nothing behind it is not a button. */
	import { ROW_STYLE } from './context-parts.ts';
	import { formatTokens, percentLabel, type BreakdownRow } from '#lib/utils/context-breakdown.ts';

	interface Props {
		row: BreakdownRow;
		/** The line under the name: the row's own, or a count ("3 notes"). */
		detail?: string;
	}

	let { detail, row }: Props = $props();

	const style = $derived(ROW_STYLE[row.key]);
	const line = $derived(detail ?? style.line);
</script>

<div class="flex min-h-11 items-center gap-2.5 px-1 py-1.5" data-exact={row.exact} data-testid="context-row-{row.key}" data-tokens={row.tokens}>
	<span aria-hidden="true" class="size-3 shrink-0 rounded-[3px] {style.swatch}"></span>

	<span class="min-w-0 flex-1">
		<span class="block truncate text-body-sm">{style.label}</span>

		{#if line}<span class="block truncate text-caption text-muted-foreground">{line}</span>{/if}
	</span>

	<span class="shrink-0 text-right text-body-sm tabular-nums" data-testid="context-row-{row.key}-tokens">{#if !row.exact}<span class="text-caption text-muted-foreground">about </span>{/if}{formatTokens(row.tokens)}</span>

	<span class="w-10 shrink-0 text-right text-caption tabular-nums text-muted-foreground">{percentLabel(row.share)}</span>
</div>
