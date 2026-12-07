<script lang="ts">
	/**
	 * The files the assistant made for you, as a shelf of cards: a picture shows itself, a text file shows its first
	 * lines, so you can tell them apart without opening them. Picking one opens it underneath (pictures full size, text
	 * in full), and picking it again closes it. Nothing here can run: the store serves every file as a picture or as
	 * plain text.
	 */
	import ArtifactCard from './ArtifactCard.svelte';
	import HomeRow from './HomeRow.svelte';
	import { type ArtifactRow, artifactUrl } from '#lib/services/home.service.ts';
	import FileCodeIcon from 'phosphor-svelte/lib/FileCodeIcon';
	import FileIcon from 'phosphor-svelte/lib/FileIcon';
	import FileTextIcon from 'phosphor-svelte/lib/FileTextIcon';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import ImageIcon from 'phosphor-svelte/lib/ImageIcon';
	import TableIcon from 'phosphor-svelte/lib/TableIcon';

	interface Props {
		artifacts: ArtifactRow[];
		/** how many cards to show; the rest are counted */
		limit?: number;
		/** cards in a grid, or one row per file */
		layout?: 'list' | 'grid';
		/** the one to open first (from the address), by path */
		initial?: string | null;
	}

	let { artifacts, initial = null, layout = 'grid', limit = 9 }: Props = $props();

	const icons = { code: FileCodeIcon, data: TableIcon, document: FileTextIcon, image: ImageIcon, other: FileIcon, web: GlobeIcon };

	let filter = $state<'all' | ArtifactRow['kind']>('all');
	let open = $state<string | null>(null);
	let fullText = $state<string | null>(null);

	let openedInitial = false;

	$effect(() => {
		const first = initial ? artifacts.find((a) => a.path === initial) : undefined;

		if (first && !openedInitial) {
			openedInitial = true;
			void pick(first);
		}
	});

	const kinds = $derived([...new Set(artifacts.map((a) => a.kind))]);
	const shown = $derived(artifacts.filter((a) => filter === 'all' || a.kind === filter).slice(0, limit));
	const hidden = $derived(artifacts.filter((a) => filter === 'all' || a.kind === filter).length - shown.length);
	const opened = $derived(artifacts.find((a) => a.path === open) ?? null);

	function size(bytes: number): string {
		return bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
	}

	function age(seconds: number): string {
		const s = Date.now() / 1000 - seconds;

		return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
	}

	async function pick(artifact: ArtifactRow) {
		if (open === artifact.path) return void (open = null);

		open = artifact.path;
		fullText = null;

		if (artifact.kind !== 'image' && artifact.size < 512 * 1024 && !artifact.name.endsWith('.pdf')) {
			try {
				const response = await fetch(artifactUrl(artifact.path));

				fullText = response.ok ? await response.text() : null;
			} catch {
				fullText = null;
			}
		}
	}
</script>

{#if kinds.length > 1}
	<div aria-label="Show artifacts of one kind" class="mb-2 flex flex-wrap gap-1" role="tablist">
		{#each ['all', ...kinds] as kind (kind)}
			<button
				aria-selected={filter === kind}
				class="rounded-full border px-2.5 py-0.5 text-caption capitalize transition-colors {filter === kind ? 'border-foreground bg-foreground text-background' : 'border-border text-muted-foreground hover:text-foreground'}"
				onclick={() => (filter = kind as typeof filter)}
				role="tab"
				type="button">{kind}</button
			>
		{/each}
	</div>
{/if}

{#if layout === 'grid'}
	<div class="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="artifact-shelf">
		{#each shown as artifact (artifact.path)}
			<ArtifactCard {artifact} onclick={() => pick(artifact)} selected={open === artifact.path} />
		{/each}
	</div>
{:else}
	<div class="flex flex-col" data-testid="artifact-shelf">
		{#each shown as artifact (artifact.path)}
			<HomeRow icon={icons[artifact.kind]} ontoggle={() => pick(artifact)} status={open === artifact.path ? { text: 'Open', tone: 'good' } : undefined} subtitle={`${artifact.path} · ${size(artifact.size)} · ${age(artifact.modified)}`} testid="artifact-card" title={artifact.name} />
		{/each}
	</div>
{/if}

{#if hidden > 0}
	<p class="mt-1 text-caption text-muted-foreground">and {hidden} older</p>
{/if}

{#if opened}
	<div class="mt-3 overflow-hidden rounded-xl border border-border" data-testid="artifact-viewer">
		<div class="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
			<span class="min-w-0 truncate text-body-sm font-medium">{opened.path}</span>

			<span class="text-caption text-muted-foreground">{size(opened.size)} · {age(opened.modified)}</span>

			<button class="ml-auto text-caption underline" onclick={() => window.open(artifactUrl(opened.path), '_blank', 'noopener')} type="button">Open the file</button>

			<button class="text-caption text-muted-foreground hover:text-foreground" onclick={() => (open = null)} type="button">Close</button>
		</div>

		{#if opened.kind === 'image'}
			<img alt={opened.name} class="mx-auto max-h-[60vh] object-contain" src={artifactUrl(opened.path)} />
		{:else if fullText !== null}
			<pre class="max-h-[60vh] overflow-auto p-3 font-mono text-caption leading-relaxed whitespace-pre-wrap">{fullText}</pre>
		{:else}
			<p class="p-3 text-body-sm text-muted-foreground">This file is too big or not text, so it is not shown here. Use "Open the file".</p>
		{/if}
	</div>
{/if}
