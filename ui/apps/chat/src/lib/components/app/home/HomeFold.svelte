<script lang="ts">
	/**
	 * A folded section below the briefing, drawn as ONE unit with its rows: a plain heading (the same type as "For you" and "Catch up", no fill, no box),
	 * the count as a CountBadge (filled when the rows need you, quiet for a plain total), the "See all" link and then the fold chevron at the far right (the whole row folds on a click), a thin divider under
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
	<!-- ONE layout for a fold header (AGENTS.md "think wholistically"): title and count at the left, "See all" just left of the chevron, the chevron at the FAR RIGHT.
	     The whole row is one mouse target: the chevron button stretches over it (the `after:` overlay) while the link sits above it (`z-10`); the chevron button stays
	     the keyboard target (aria-expanded) and the row's hover fill sits on it, with padding, not a disc. -->
	<div class="group/fold relative flex min-h-11 min-w-0 items-center gap-2 border-b border-border lg:min-h-8" data-testid="home-fold-head-{id}">
		<h2 class="text-body font-medium text-muted-foreground" data-testid="home-fold-title-{id}">{title}</h2>

		{#if count}<CountBadge {count} data-testid="home-fold-count-{id}" label="{count} in {title}" {tone} />{/if}

		<span class="min-w-0 flex-1"></span>

		{#if link}<button class="relative z-10 min-h-11 shrink-0 rounded-md px-2 text-body-sm text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted/60 focus-visible:outline-none lg:min-h-8" data-testid="home-fold-link-{id}" onclick={link.onclick} type="button">{link.label}</button>{/if}

		<Tooltip.Root>
			<Tooltip.Trigger aria-controls="home-fold-body-{id}" aria-expanded={open} aria-label={verb} class="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors after:absolute after:inset-0 after:content-[''] group-hover/fold:text-foreground hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none lg:min-h-8 lg:min-w-8" data-testid="home-fold-{id}" onclick={() => (open = !open)} type="button">
				<CaretDownIcon class="transition-transform motion-reduce:transition-none {open ? 'rotate-180' : ''}" size={14} />
			</Tooltip.Trigger>

			<Tooltip.Content class="z-9999"><span>{verb}</span></Tooltip.Content>
		</Tooltip.Root>
	</div>

	<div class="min-w-0" data-testid="home-fold-body-{id}" id="home-fold-body-{id}">
		{#if open}
			<div class="pt-1">{@render children()}</div>
		{:else if summary}
			<p class="py-3 text-body-sm text-muted-foreground" data-testid="home-fold-summary-{id}">{summary}</p>
		{/if}
	</div>
</section>
