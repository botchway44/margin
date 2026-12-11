<script lang="ts">
	/** One row of the list: a swatch, the name (and at most one short line), tokens and percent. It is plain: a row with nothing behind it is not a button. */
	import { ROW_STYLE } from './context-parts.ts';
	import DisclosureChevron from '#lib/components/app/misc/DisclosureChevron.svelte';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
	import { formatTokens, percentLabel, type BreakdownRow } from '#lib/utils/context-breakdown.ts';

	interface Props {
		row: BreakdownRow;
		/** The line under the name: the row's own, or a count ("3 notes"). */
		detail?: string;
		/** Makes the row one button that opens its own screen. Rows with nothing behind them stay plain. */
		onopen?: () => void;
		/** Set (true or false) when the row folds open in place instead of going somewhere: it becomes a disclosure (aria-expanded, the fold chevron). */
		expanded?: boolean;
		/** The id of the region the row opens, for aria-controls. */
		controls?: string;
	}

	let { controls, detail, expanded, onopen, row }: Props = $props();

	const style = $derived(ROW_STYLE[row.key]);
	const line = $derived(detail ?? style.line);
</script>

{#snippet body()}
	<span aria-hidden="true" class="size-3 shrink-0 rounded-[3px] {style.swatch}"></span>

	<span class="min-w-0 flex-1 text-left">
		<span class="block truncate text-body-sm">{style.label}</span>

		{#if line}<span class="block truncate text-caption text-muted-foreground">{line}</span>{/if}
	</span>

	<span class="shrink-0 text-right text-body-sm tabular-nums" data-testid="context-row-{row.key}-tokens">{#if !row.exact}<span class="text-caption text-muted-foreground">about </span>{/if}{formatTokens(row.tokens)}</span>

	<span class="w-10 shrink-0 text-right text-caption tabular-nums text-muted-foreground">{percentLabel(row.share)}</span>

	{#if expanded !== undefined}<span class="shrink-0 text-muted-foreground"><DisclosureChevron open={expanded} /></span>{:else if onopen}<CaretRightIcon aria-hidden="true" class="shrink-0 text-muted-foreground" size={14} />{/if}
{/snippet}

{#if onopen}
	<button aria-controls={controls} aria-expanded={expanded} class="flex min-h-11 w-full items-center gap-2.5 rounded-md px-1 py-1.5 hover:bg-muted/50" data-exact={row.exact} data-testid="context-row-{row.key}" data-tokens={row.tokens} onclick={onopen} type="button">
		{@render body()}
	</button>
{:else}
	<div class="flex min-h-11 items-center gap-2.5 px-1 py-1.5" data-exact={row.exact} data-testid="context-row-{row.key}" data-tokens={row.tokens}>
		{@render body()}
	</div>
{/if}
