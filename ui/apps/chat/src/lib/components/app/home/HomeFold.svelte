<script lang="ts">
	/**
	 * A folded section below the briefing, drawn as ONE unit with its rows: a plain heading (the same type as "For you" and "Catch up", no fill, no box),
	 * the count in muted text, the "See all" link and a small chevron button (the keyboard target; the whole heading row also folds it for the mouse) together at the far right, the link just left of the chevron, a thin divider under
	 * all of that, and the rows directly below on the same left edge. Closed, ONE muted line says what is inside. Folding hides a whole section; no row
	 * ever expands (AGENTS.md "never expand inline in a list": the rows stay plain links to their own pages). The state is only for this visit.
	 */
	import * as Tooltip from '@ggml-org/llama-ui/ui/tooltip';
	import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon';
	import type { Snippet } from 'svelte';

	interface Props {
		title: string;
		/** one muted line that says what is inside, shown while closed */
		summary?: string;
		count?: number;
		link?: { label: string; onclick: () => void };
		open?: boolean;
		id: string;
		children: Snippet;
	}

	let { children, count, id, link, open = $bindable(false), summary = '', title }: Props = $props();

	const verb = $derived(`${open ? 'Hide' : 'Show'} ${title}`);
</script>

<section class="min-w-0" data-testid="home-section-{id}">
	<!-- the whole heading row folds it for the mouse; the chevron button is the keyboard target, so the row itself is not a tab stop -->
	<div class="flex min-w-0 cursor-pointer items-center gap-1 border-b border-border" data-testid="home-fold-head-{id}" onclick={() => (open = !open)} role="presentation">
		<h2 class="text-body font-medium text-muted-foreground" data-testid="home-fold-title-{id}">{title}</h2>

		{#if count}<span class="text-body-sm text-muted-foreground" data-testid="home-fold-count-{id}">{count}</span>{/if}

		<div class="ml-auto flex shrink-0 items-center gap-1">
			{#if link}<button class="min-h-11 shrink-0 rounded-md px-2 text-body-sm text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted/60 focus-visible:outline-none lg:min-h-8" data-testid="home-fold-link-{id}" onclick={(e) => { e.stopPropagation(); link.onclick(); }} type="button">{link.label}</button>{/if}

			<Tooltip.Root>
				<Tooltip.Trigger aria-controls="home-fold-body-{id}" aria-expanded={open} aria-label={verb} class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none lg:size-8" data-testid="home-fold-{id}" onclick={(e) => { e.stopPropagation(); open = !open; }} type="button">
					<CaretDownIcon class="transition-transform motion-reduce:transition-none {open ? 'rotate-180' : ''}" size={14} />
				</Tooltip.Trigger>

				<Tooltip.Content class="z-9999"><span>{verb}</span></Tooltip.Content>
			</Tooltip.Root>
		</div>
	</div>

	<div class="min-w-0" data-testid="home-fold-body-{id}" id="home-fold-body-{id}">
		{#if open}
			<div class="pt-1">{@render children()}</div>
		{:else if summary}
			<p class="py-3 text-body-sm text-muted-foreground" data-testid="home-fold-summary-{id}">{summary}</p>
		{/if}
	</div>
</section>
