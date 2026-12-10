<script lang="ts">
	/**
	 * One row of a Context screen: a label, at most one short line, and a size. With `onopen` it is one button (a row you tap goes
	 * somewhere: another screen here, or a page); without it, a plain row. Never holds more than that (rule 22).
	 */
	import { formatTokens } from '#lib/utils/context-breakdown.ts';
	import DisclosureChevron from '#lib/components/app/misc/DisclosureChevron.svelte';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';

	interface Props {
		exact?: boolean;
		label: string;
		line?: string;
		onopen?: () => void;
		/** Set when the row folds open in place: it becomes a disclosure (aria-expanded, the fold chevron). */
		expanded?: boolean;
		controls?: string;
		testid: string;
		/** Omitted for a row that is only a name. */
		tokens?: number;
	}

	let { controls, exact = true, expanded, label, line = '', onopen, testid, tokens }: Props = $props();
</script>

{#snippet body()}
	<span class="min-w-0 flex-1 text-left">
		<span class="block truncate text-body-sm">{label}</span>

		{#if line}<span class="block truncate text-caption text-muted-foreground">{line}</span>{/if}
	</span>

	{#if tokens !== undefined}
		<span class="shrink-0 text-right text-body-sm tabular-nums" data-testid="{testid}-tokens">{#if !exact}<span class="text-caption text-muted-foreground">about </span>{/if}{formatTokens(tokens)}</span>
	{/if}

	{#if expanded !== undefined}<span class="shrink-0 text-muted-foreground"><DisclosureChevron open={expanded} /></span>{:else if onopen}<CaretRightIcon aria-hidden="true" class="shrink-0 text-muted-foreground" size={14} />{/if}
{/snippet}

{#if onopen}
	<button aria-controls={controls} aria-expanded={expanded} class="flex min-h-11 w-full items-center gap-2.5 rounded-md px-1 py-1.5 hover:bg-muted/50" data-exact={exact} data-testid={testid} data-tokens={tokens} onclick={onopen} type="button">
		{@render body()}
	</button>
{:else}
	<div class="flex min-h-11 items-center gap-2.5 px-1 py-1.5" data-exact={exact} data-testid={testid} data-tokens={tokens}>
		{@render body()}
	</div>
{/if}
