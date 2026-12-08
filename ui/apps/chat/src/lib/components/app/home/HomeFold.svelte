<script lang="ts">
	/**
	 * A quiet section below the briefing: one soft header line (title, count, and a link to its own page). Opening it
	 * shows the section's rows below the header; the rows themselves never expand. The state is only for this visit.
	 */
	import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon';
	import type { Snippet } from 'svelte';

	interface Props {
		title: string;
		/** a few words that say what is inside, shown while closed */
		hint?: string;
		count?: number;
		link?: { label: string; onclick: () => void };
		open?: boolean;
		id: string;
		children: Snippet;
	}

	let { children, count, hint = '', id, link, open = $bindable(false), title }: Props = $props();
</script>

<section class="min-w-0" data-testid="home-section-{id}">
	<div class="flex min-h-12 min-w-0 items-center gap-2 rounded-xl bg-muted/30 pr-3 transition-colors hover:bg-muted/50">
		<button aria-expanded={open} class="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl px-4 text-left focus-visible:outline-none" data-testid="home-fold-{id}" onclick={() => (open = !open)} type="button">
			<span class="text-body-sm font-medium">{title}</span>

			{#if count}<span class="text-caption text-muted-foreground">{count}</span>{/if}

			{#if hint && !open}<span class="min-w-0 truncate text-caption text-muted-foreground max-md:hidden">{hint}</span>{/if}

			<CaretDownIcon class="ml-auto shrink-0 text-muted-foreground transition-transform {open ? 'rotate-180' : ''}" size={14} />
		</button>

		{#if link}<button class="min-h-11 shrink-0 rounded-md px-1 text-body-sm text-muted-foreground hover:text-foreground md:min-h-9" onclick={link.onclick} type="button">{link.label}</button>{/if}
	</div>

	{#if open}<div class="mt-3 min-w-0 px-1">{@render children()}</div>{/if}
</section>
