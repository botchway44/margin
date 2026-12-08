<script lang="ts">
	/**
	 * A folded section below the briefing, drawn as ONE unit with its rows: a plain heading (the same type as "For you" and "Catch up", no fill, no box),
	 * the count as a CountBadge (filled when the rows need you, quiet for a plain total), a small chevron button right after the title that folds it, the "See all" link at the far right, a thin divider under
	 * all of that, and the rows directly below on the same left edge. Closed, ONE muted line says what is inside. Folding hides a whole section; no row
	 * ever expands (AGENTS.md "never expand inline in a list": the rows stay plain links to their own pages). The state is only for this visit.
	 */
	import * as Tooltip from '@ggml-org/llama-ui/ui/tooltip';
	import CountBadge from '#lib/components/app/badges/CountBadge.svelte';
	import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon';
	import type { Snippet } from 'svelte';

	interface Props {
		title: string;
		/** one muted line that says what is inside, shown while closed */
		summary?: string;
		count?: number;
		/** `default` (filled) when the rows need the person, `quiet` when the number is only a total */
		tone?: 'default' | 'quiet';
		link?: { label: string; onclick: () => void };
		open?: boolean;
		id: string;
		children: Snippet;
	}

	let { children, count, id, link, open = $bindable(false), summary = '', title, tone = 'quiet' }: Props = $props();

	const verb = $derived(`${open ? 'Hide' : 'Show'} ${title}`);
</script>

<section class="min-w-0" data-testid="home-section-{id}">
	<div class="flex min-w-0 items-center gap-1 border-b border-border" data-testid="home-fold-head-{id}">
		<h2 class="text-body font-medium text-muted-foreground" data-testid="home-fold-title-{id}">{title}</h2>

		{#if count}<CountBadge {count} data-testid="home-fold-count-{id}" label="{count} in {title}" {tone} />{/if}

		<Tooltip.Root>
			<Tooltip.Trigger aria-controls="home-fold-body-{id}" aria-expanded={open} aria-label={verb} class="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none lg:size-8" data-testid="home-fold-{id}" onclick={() => (open = !open)} type="button">
				<CaretDownIcon class="transition-transform motion-reduce:transition-none {open ? 'rotate-180' : ''}" size={14} />
			</Tooltip.Trigger>

			<Tooltip.Content class="z-9999"><span>{verb}</span></Tooltip.Content>
		</Tooltip.Root>

		{#if link}<button class="ml-auto min-h-11 shrink-0 rounded-md px-2 text-body-sm text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted/60 focus-visible:outline-none lg:min-h-8" data-testid="home-fold-link-{id}" onclick={link.onclick} type="button">{link.label}</button>{/if}
	</div>

	<div class="min-w-0" data-testid="home-fold-body-{id}" id="home-fold-body-{id}">
		{#if open}
			<div class="pt-1">{@render children()}</div>
		{:else if summary}
			<p class="py-3 text-body-sm text-muted-foreground" data-testid="home-fold-summary-{id}">{summary}</p>
		{/if}
	</div>
</section>
