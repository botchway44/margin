<script lang="ts">
	/**
	 * One file the assistant made, as a card: a page-like preview of it (the app's own colours) (a picture shows itself, a
	 * text file its first lines), then its name and when it was made.
	 */
	import { type ArtifactRow,artifactUrl } from '#lib/services/home.service.ts';

	interface Props {
		artifact: ArtifactRow;
		selected?: boolean;
		onclick: () => void;
	}

	let { artifact, onclick, selected = false }: Props = $props();


	function when(seconds: number): string {
		const s = Date.now() / 1000 - seconds;

		if (s < 90) return 'just now';

		if (s < 3600) return `${Math.round(s / 60)}m ago`;

		if (s < 86400) return `${Math.round(s / 3600)}h ago`;

		return new Date(seconds * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
	}

	const title = $derived(artifact.preview.match(/^#+\s*(.+)$/m)?.[1] ?? '');
	const body = $derived(title ? artifact.preview.replace(/^#+\s*.+$/m, '').trim() : artifact.preview);
</script>

<button
	class="group flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-card text-left transition-colors hover:border-foreground/30 {selected ? 'border-foreground/60' : 'border-border'}"
	data-testid="artifact-card"
	{onclick}
	title={artifact.path}
	type="button"
>
	<div class="relative h-28 w-full overflow-hidden bg-muted">
		<div class="absolute inset-x-6 top-4 bottom-0 overflow-hidden rounded-t-lg border border-b-0 border-border bg-background transition-transform duration-200 ease-out group-hover:-translate-y-1">
			{#if artifact.kind === 'image'}
				<img alt="" class="size-full object-cover" loading="lazy" src={artifactUrl(artifact.path)} />
			{:else if artifact.preview}
				<div class="p-2.5">
					{#if title}<div class="mb-1 truncate text-caption font-semibold">{title}</div>{/if}

					<pre class="overflow-hidden font-mono text-caption-sm leading-tight whitespace-pre-wrap text-muted-foreground">{body.slice(0, 220)}</pre>
				</div>
			{:else}
				<div class="space-y-1.5 p-3">
					<div class="h-1.5 w-1/2 rounded-full bg-muted"></div>

					<div class="h-1.5 w-3/4 rounded-full bg-muted"></div>

					<div class="h-1.5 w-2/3 rounded-full bg-muted"></div>
				</div>
			{/if}
		</div>
	</div>

	<div class="flex min-w-0 items-baseline gap-2 px-3 py-2.5">
		<span class="min-w-0 flex-1 truncate text-body-sm">{artifact.name}</span>

		<span class="shrink-0 text-caption text-muted-foreground">{when(artifact.modified)}</span>
	</div>
</button>
