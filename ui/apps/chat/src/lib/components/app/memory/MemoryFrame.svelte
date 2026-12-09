<script lang="ts">
	/**
	 * The one frame of every Memory page: a breadcrumb back through where you came from, the title, one line under it, and the page's own content.
	 * A page asks one thing (rule 22): the frame never holds a second decision, only the way back.
	 */
	import { goto } from '#lib/utils/navigation.ts';
	import type { ResolvedPathname } from '$app/types';
	import type { Snippet } from 'svelte';

	interface Crumb {
		label: string;
		href?: ResolvedPathname;
	}

	interface Props {
		crumbs?: Crumb[];
		title: string;
		subtitle?: string;
		testid: string;
		/** a link or button at the title's right end (on a phone it drops under the title) */
		trailing?: Snippet;
		children: Snippet;
	}

	let { children, crumbs = [], subtitle = '', testid, title, trailing }: Props = $props();
</script>

<div
	class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8"
	data-testid={testid}
>
	{#if crumbs.length}
		<nav
			class="flex min-w-0 flex-wrap items-center gap-x-1 text-body-sm text-muted-foreground"
			data-testid="memory-breadcrumb"
		>
			{#each crumbs as crumb (crumb.label + (crumb.href ?? ''))}
				{#if crumb.href}
					{@const href = crumb.href}
					<a
						class="inline-flex min-h-11 min-w-0 max-w-[16rem] items-center truncate hover:text-foreground md:min-h-0"
						{href}
						onclick={(event) => {
							event.preventDefault();
							void goto(href);
						}}>{crumb.label}</a
					>

					<span aria-hidden="true"> / </span>
				{:else}
					<span class="min-w-0 truncate text-foreground">{crumb.label}</span>
				{/if}
			{/each}
		</nav>
	{/if}

	<div class="flex flex-wrap items-start justify-between gap-3">
		<div class="min-w-0">
			<h1
				class="font-serif text-display font-normal tracking-tight break-words"
				data-testid="memory-title"
			>
				{title}
			</h1>

			{#if subtitle}<p class="text-body-sm text-muted-foreground" data-testid="memory-subtitle">
					{subtitle}
				</p>{/if}
		</div>

		{@render trailing?.()}
	</div>

	{@render children()}
</div>
