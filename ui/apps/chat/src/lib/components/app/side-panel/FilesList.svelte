<script lang="ts">
	/** The Files view: what the chat made in its folder. Picking a row opens that file as a tab of its own (docs/plans/panel-tabs.md). */
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { LIST_ROW_CLASS } from '#lib/constants/css-classes.constants.ts';
	import { fileItem } from '#lib/stores/panel-tabs.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { age, type PanelHome } from '#lib/utils/panel-home.svelte.ts';
	import FileCodeIcon from 'phosphor-svelte/lib/FileCodeIcon';
	import FileIcon from 'phosphor-svelte/lib/FileIcon';
	import FileTextIcon from 'phosphor-svelte/lib/FileTextIcon';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import ImageIcon from 'phosphor-svelte/lib/ImageIcon';
	import TableIcon from 'phosphor-svelte/lib/TableIcon';

	let { home }: { home: PanelHome } = $props();

	const icons = { code: FileCodeIcon, data: TableIcon, document: FileTextIcon, image: ImageIcon, other: FileIcon, web: GlobeIcon };
	const files = $derived(home.snap?.artifacts ?? []);
</script>

<div class="h-full overflow-auto p-2 outline-none" data-testid="side-files" tabindex="-1">
	<Loadable back={false} onretry={() => home.load()} state={{ count: files.length, failed: home.snap !== null && home.snap.artifacts === null, loaded: home.snap !== null }} testid="side-files" what="the files">
		{#snippet skeleton()}<SkeletonRows count={5} rowClass="h-[3.25rem] rounded-lg" />{/snippet}

		{#if files.length === 0}<p class="p-2 text-body-sm text-muted-foreground">No files yet. What I make in the sandbox shows up here.</p>{/if}

		{#each files as f (f.path)}
			{@const Icon = icons[f.kind]}
			<button class="flex w-full min-w-0 items-center gap-2.5 text-left {LIST_ROW_CLASS}" data-testid="side-file" onclick={() => sidePanel.openTab(fileItem(f.path))} type="button">
				<span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted"><Icon size={16} /></span>

				<span class="min-w-0 flex-1">
					<span class="block truncate text-body-sm">{f.name}</span>

					<span class="block truncate text-caption text-muted-foreground">{f.path} · {age(f.modified)}</span>
				</span>
			</button>
		{/each}
	</Loadable>
</div>
