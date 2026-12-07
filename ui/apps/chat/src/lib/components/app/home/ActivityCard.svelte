<script lang="ts">
	/**
	 * One activity as a card: a page-like preview (a picture shows itself; a task, an update or a text file shows its
	 * label, title and first lines), then its title and when it happened. Colours are the app's own.
	 */
	import { type ActivityItem, artifactUrl } from '#lib/services/home.service.ts';

	interface Props {
		item: ActivityItem;
		onclick: () => void;
	}

	let { item, onclick }: Props = $props();

	function when(seconds: number): string {
		const s = Date.now() / 1000 - seconds;

		if (s < 90) return 'just now';

		if (s < 3600) return `${Math.round(s / 60)}m ago`;

		if (s < 86400) return `${Math.round(s / 3600)}h ago`;

		return new Date(seconds * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
	}

	const heading = $derived(item.kind === 'file' ? (item.excerpt.match(/^#+\s*(.+)$/m)?.[1] ?? '') : item.title);
	const body = $derived(item.kind === 'file' && heading ? item.excerpt.replace(/^#+\s*.+$/m, '').trim() : item.excerpt);
</script>

<button
	class="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card text-left transition-colors hover:border-foreground/30"
	data-kind={item.kind}
	data-testid="activity-card"
	{onclick}
	title={item.title}
	type="button"
>
	<div class="relative h-28 w-full overflow-hidden bg-muted">
		<div class="absolute inset-x-6 top-4 bottom-0 overflow-hidden rounded-t-lg border border-b-0 border-border bg-background transition-transform duration-200 ease-out group-hover:-translate-y-1">
			{#if item.artifact?.kind === 'image'}
				<img alt="" class="size-full object-cover" loading="lazy" src={artifactUrl(item.artifact.path)} />
			{:else}
				<div class="p-2.5">
					<div class="mb-1 truncate text-caption-sm tracking-wide text-muted-foreground uppercase {item.needsYou ? 'text-primary' : ''}">{item.label}</div>

					{#if heading}<div class="mb-1 truncate text-caption font-semibold">{heading}</div>{/if}

					<p class="line-clamp-4 text-caption-sm leading-snug whitespace-pre-wrap text-muted-foreground {item.kind === 'file' ? 'font-mono' : ''}">{body.slice(0, 240)}</p>
				</div>
			{/if}
		</div>
	</div>

	<div class="flex min-w-0 items-baseline gap-2 px-3 py-2.5">
		<span class="min-w-0 flex-1 truncate text-body-sm">{item.title}</span>

		<span class="shrink-0 text-caption text-muted-foreground">{when(item.time)}</span>
	</div>
</button>
