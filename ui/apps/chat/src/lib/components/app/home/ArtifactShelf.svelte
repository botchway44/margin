<script lang="ts">
	/**
	 * The files the assistant made for you: cards in a grid, or one row per file. Picking one opens it in the side
	 * panel on the right (pictures as themselves, text in full). Nothing here can run: the store serves every file as
	 * a picture or as plain text.
	 */
	import ArtifactCard from './ArtifactCard.svelte';
	import HomeRow from './HomeRow.svelte';
	import type { ArtifactRow } from '#lib/services/home.service.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import FileCodeIcon from 'phosphor-svelte/lib/FileCodeIcon';
	import FileIcon from 'phosphor-svelte/lib/FileIcon';
	import FileTextIcon from 'phosphor-svelte/lib/FileTextIcon';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import ImageIcon from 'phosphor-svelte/lib/ImageIcon';
	import TableIcon from 'phosphor-svelte/lib/TableIcon';

	interface Props {
		artifacts: ArtifactRow[];
		/** how many to show; the rest are counted */
		limit?: number;
		/** cards in a grid, or one row per file */
		layout?: 'list' | 'grid';
		/** the one to open first (from the address), by path */
		initial?: string | null;
	}

	let { artifacts, initial = null, layout = 'grid', limit = 9 }: Props = $props();

	const icons = { code: FileCodeIcon, data: TableIcon, document: FileTextIcon, image: ImageIcon, other: FileIcon, web: GlobeIcon };
	let filter = $state<'all' | ArtifactRow['kind']>('all');
	let openedInitial = false;

	$effect(() => {
		if (initial && !openedInitial && artifacts.some((a) => a.path === initial)) {
			openedInitial = true;
			sidePanel.show('files', initial);
		}
	});

	const kinds = $derived([...new Set(artifacts.map((a) => a.kind))]);
	const matching = $derived(artifacts.filter((a) => filter === 'all' || a.kind === filter));
	const shown = $derived(matching.slice(0, limit));
	const isOpen = (path: string) => sidePanel.isOpen && sidePanel.tab === 'files' && sidePanel.file === path;

	function size(bytes: number): string {
		return bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
	}

	function age(seconds: number): string {
		const s = Date.now() / 1000 - seconds;

		return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
	}
</script>

{#if kinds.length > 1}
	<div aria-label="Show files of one kind" class="mb-2 flex flex-wrap gap-1" role="tablist">
		{#each ['all', ...kinds] as kind (kind)}
			<button aria-selected={filter === kind} class="rounded-full border px-2.5 py-0.5 text-caption capitalize transition-colors {filter === kind ? 'border-foreground bg-foreground text-background' : 'border-border text-muted-foreground hover:text-foreground'}" onclick={() => (filter = kind as typeof filter)} role="tab" type="button">{kind}</button>
		{/each}
	</div>
{/if}

{#if layout === 'grid'}
	<div class="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="artifact-shelf">
		{#each shown as artifact (artifact.path)}
			<ArtifactCard {artifact} onclick={() => sidePanel.show('files', artifact.path)} selected={isOpen(artifact.path)} />
		{/each}
	</div>
{:else}
	<div class="flex min-w-0 flex-col" data-testid="artifact-shelf">
		{#each shown as artifact (artifact.path)}
			<HomeRow icon={icons[artifact.kind]} ontoggle={() => sidePanel.show('files', artifact.path)} status={isOpen(artifact.path) ? { text: 'Open', tone: 'good' } : undefined} subtitle={`${artifact.path} · ${size(artifact.size)} · ${age(artifact.modified)}`} testid="artifact-card" title={artifact.name} />
		{/each}
	</div>
{/if}

{#if matching.length > shown.length}
	<p class="mt-1 text-caption text-muted-foreground">and {matching.length - shown.length} older (all of them in the side panel's Files)</p>
{/if}
