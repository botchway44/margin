<script lang="ts">
	/**
	 * The cells of a prepared change, one row each: the address, what the cell holds now (muted) and what it will hold (strong). Values are plain text
	 * (never {@html}) written the way the desktop window writes them (text in quotes, line breaks, tabs and invisible characters written out), an empty cell says "(empty)", so a value written by someone
	 * else cannot draw a button or another row. Used by the card (clipped) and the review dialog (the whole value).
	 */
	import { type ChangeCell, shownBefore, shownValue } from '#lib/utils/change-approve.ts';
	import ArrowRightIcon from 'phosphor-svelte/lib/ArrowRightIcon';

	interface Props {
		cells: ChangeCell[];
		/** characters shown of a value before "..." (the card clips; the dialog shows the whole value) */
		limit: number;
		/** what the card says when a value is cut: Show all */
		onshowall?: () => void;
	}

	let { cells, limit, onshowall }: Props = $props();

	const rows = $derived(cells.map((cell) => ({ a1: cell.a1, after: shownValue(cell.after, '', limit), before: shownBefore(cell, limit) })));
</script>

<ul class="flex flex-col" data-testid="change-cells">
	{#each rows as row (row.a1)}
		<li class="flex flex-col gap-0.5 border-t border-border py-2 first:border-t-0 sm:flex-row sm:items-baseline sm:gap-3" data-cell={row.a1} data-testid="change-cell">
			<span class="w-16 shrink-0 font-mono text-caption font-medium" data-testid="change-address">{row.a1}</span>

			<span class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-body-sm">
				<span class="sr-only">was</span>

				<span class="break-all {row.before.empty ? 'italic' : ''} text-muted-foreground" data-testid="change-before">{row.before.text}</span>

				<ArrowRightIcon aria-hidden="true" class="shrink-0 self-center text-muted-foreground" size={14} />

				<span class="sr-only">now</span>

				<span class="break-all font-medium {row.after.empty ? 'italic' : ''}" data-testid="change-after">{row.after.text}</span>
			</span>
		</li>
	{/each}
</ul>

{#if onshowall && rows.some((r) => r.before.clipped || r.after.clipped)}
	<button class="min-h-11 self-start text-body-sm underline underline-offset-2 md:min-h-0" data-testid="change-show-all" onclick={onshowall} type="button">Show all</button>
{/if}
