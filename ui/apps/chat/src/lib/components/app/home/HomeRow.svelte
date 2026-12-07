<script lang="ts">
	/**
	 * One row of Home: an icon tile, a title over one line of detail, a status pill and an action on the right. The
	 * divider starts under the text, not the icon. Clicking the text opens the row's detail under it (when it has one).
	 */
	import type { Component, Snippet } from 'svelte';

	interface Props {
		icon: Component<{ size?: number | string }>;
		title: string;
		subtitle?: string;
		status?: { text: string; tone?: 'attention' | 'quiet' | 'good' | 'bad' };
		/** a small dot before the title, e.g. an unread update */
		dot?: boolean;
		open?: boolean;
		ontoggle?: () => void;
		actions?: Snippet;
		detail?: Snippet;
		/** an address under the text, clickable (opens in the person's browser) */
		link?: { text: string; onclick: () => void };
		id?: string;
		testid?: string;
	}

	let { actions, detail, dot = false, icon: Icon, id, link, ontoggle, open = false, status, subtitle = '', testid, title }: Props = $props();

	const tones = {
		attention: 'bg-primary/10 text-primary',
		bad: 'bg-destructive/10 text-destructive',
		good: 'bg-muted text-foreground',
		quiet: 'bg-muted text-muted-foreground'
	};
</script>

<div class="flex min-w-0 scroll-mt-24 items-start gap-3" data-testid={testid} {id}>
	<div class="mt-3 flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
		<Icon size={18} />
	</div>

	<div class="min-w-0 flex-1 border-b border-border py-3">
		<div class="flex flex-wrap items-center gap-x-3 gap-y-2">
			<button aria-expanded={detail ? open : undefined} class="min-w-0 flex-1 basis-56 text-left" disabled={!ontoggle} onclick={() => ontoggle?.()} type="button">
				<span class="flex w-full min-w-0 items-center gap-1.5 text-body-sm font-medium">
					{#if dot}<span class="size-1.5 shrink-0 rounded-full bg-primary"></span>{/if}

					<span class="min-w-0 truncate">{title}</span>
				</span>

				{#if subtitle}<span class="block truncate text-caption text-muted-foreground">{subtitle}</span>{/if}
			</button>

			{#if status}
				<span class="shrink-0 rounded-full px-2 py-0.5 text-caption {tones[status.tone ?? 'quiet']}">{status.text}</span>
			{/if}

			{#if actions}<div class="flex shrink-0 items-center gap-1.5">{@render actions()}</div>{/if}
		</div>

		{#if link}
			<button class="block max-w-full truncate text-left text-caption text-primary underline underline-offset-2" data-testid="row-link" onclick={link.onclick} type="button">{link.text}</button>
		{/if}

		{#if open && detail}
			<div class="pt-3">{@render detail()}</div>
		{/if}
	</div>
</div>
