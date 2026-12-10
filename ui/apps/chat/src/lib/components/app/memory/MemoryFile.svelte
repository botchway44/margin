<script lang="ts">
	/**
	 * One work file: the file itself (the latest) and each saved earlier version, newest first. One question: which version? A row opens that
	 * version's own page. Status is a shape and a word (latest, saved, archived), never a colour alone. Nothing expands here.
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import MemorySection from './MemorySection.svelte';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { getFile, type MemoryFileVersion } from '#lib/services/memory-page.service.ts';
	import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { chatTitle, localPage, memoryLinks, sizeText, whenText } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import ArchiveIcon from 'phosphor-svelte/lib/ArchiveIcon';
	import CheckCircleIcon from 'phosphor-svelte/lib/CheckCircleIcon';
	import ClockCounterClockwiseIcon from 'phosphor-svelte/lib/ClockCounterClockwiseIcon';
	import FileTextIcon from 'phosphor-svelte/lib/FileTextIcon';
	import { onMount } from 'svelte';

	let { id, path }: { id: string; path: string } = $props();

	const file = createMemoryLoad(() => getFile(id, path));
	const rows = new InfiniteList<MemoryFileVersion>(
		async (cursor) => localPage(file.data?.versions ?? [], cursor),
		(version) => String(version.number)
	);

	onMount(async () => {
		await file.load();
		await rows.loadFirst();
	});
</script>

<MemoryFrame
	crumbs={[
		{ href: memoryLinks.list(), label: 'Memory' },
		{ href: memoryLinks.chat(id), label: chatTitle(file.data?.chatName ?? null) },
		{ href: memoryLinks.files(id), label: 'Files' },
		{ label: path }
	]}
	subtitle="The file keeps its name and holds the latest. Each time it was replaced, what it held was kept."
	testid="memory-file"
	title={path}
>
	{#if file.missing}
		<p class="text-body-sm text-muted-foreground" data-testid="memory-file-gone">
			This file is not here. <a class="underline" href={memoryLinks.files(id)}>Back to the files</a>
		</p>
	{:else if file.view === 'error'}
		<LoadError onretry={() => file.retry()} testid="memory-file" what="this file" />
	{:else if file.view === 'loading' || !file.data}
		<div aria-busy="true" data-testid="memory-file-loading">
			<SkeletonRows
				count={3}
				gapClass="gap-0"
				rowClass="h-[4.5rem] rounded-none border-b border-border"
			/>
		</div>
	{:else}
		<MemorySection testid="memory-versions" title="Versions, newest first">
			{#if file.data.present}
				<HomeRow
					data={{ 'data-version': 'latest' }}
					icon={FileTextIcon}
					onopen={() => goto(memoryLinks.version(id, 'latest', path))}
					status={{ icon: CheckCircleIcon, text: 'Latest', tone: 'good' }}
					subtitle={[sizeText(file.data.size), whenText(file.data.modified)]
						.filter(Boolean)
						.join(' · ')}
					testid="memory-version-row"
					title={`Version ${file.data.latest}`}
				/>
			{:else}
				<p class="py-2 text-body-sm text-muted-foreground" data-testid="memory-file-deleted">
					This file was deleted from the folder. Its earlier versions are kept.
				</p>
			{/if}

			{#each rows.items as version (version.number)}
				<HomeRow
					data={{
						'data-archived': String(version.archived),
						'data-version': String(version.number)
					}}
					icon={version.archived ? ArchiveIcon : ClockCounterClockwiseIcon}
					onopen={() => goto(memoryLinks.version(id, version.number, path))}
					status={{
						icon: version.archived ? ArchiveIcon : ClockCounterClockwiseIcon,
						text: version.archived ? 'Archived' : 'Saved',
						tone: 'quiet'
					}}
					subtitle={[sizeText(version.size), whenText(version.time)].filter(Boolean).join(' · ')}
					testid="memory-version-row"
					title={`Version ${version.number}`}
				/>
			{/each}

			<InfiniteSentinel list={rows} rowClass="h-[4.5rem]" rows={2} testid="memory-versions" />
		</MemorySection>
	{/if}
</MemoryFrame>
