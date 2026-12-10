<script lang="ts">
	/**
	 * The files the model made in a chat's working folder. One question: which file? A row opens that file's own page, where its versions are. Nothing
	 * expands here. A file that was deleted from the folder is still listed while its earlier versions are kept (a shape and words, not only a colour).
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import MemorySection from './MemorySection.svelte';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { getFiles, type MemoryWorkFile } from '#lib/services/memory-page.service.ts';
	import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { chatTitle, fileLine, localPage, memoryLinks } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import FileTextIcon from 'phosphor-svelte/lib/FileTextIcon';
	import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
	import { onMount } from 'svelte';

	let { id }: { id: string } = $props();

	const files = createMemoryLoad(() => getFiles(id));
	const rows = new InfiniteList<MemoryWorkFile>(
		async (cursor) => localPage(files.data?.files ?? [], cursor),
		(file) => file.path
	);

	onMount(async () => {
		await files.load();
		await rows.loadFirst();
	});
</script>

<MemoryFrame
	crumbs={[
		{ href: memoryLinks.list(), label: 'Memory' },
		{ href: memoryLinks.chat(id), label: chatTitle(files.data?.chatName ?? null) },
		{ label: 'Files' }
	]}
	subtitle="Files the model made in this chat. Open one to see its earlier versions."
	testid="memory-files"
	title="Files"
>
	{#if files.view === 'error'}
		<LoadError onretry={() => files.retry()} testid="memory-files" what="the files" />
	{:else if files.view === 'loading' || !files.data}
		<div aria-busy="true" data-testid="memory-files-loading">
			<SkeletonRows
				count={3}
				gapClass="gap-0"
				rowClass="h-[4.5rem] rounded-none border-b border-border"
			/>
		</div>
	{:else}
		<MemorySection testid="memory-files-list" title="Newest first">
			{#each rows.items as file (file.path)}
				<HomeRow
					data={{ 'data-file': file.path, 'data-present': String(file.present) }}
					icon={FileTextIcon}
					onopen={() => goto(memoryLinks.file(id, file.path))}
					status={file.present ? undefined : { icon: TrashIcon, text: 'Deleted', tone: 'quiet' }}
					subtitle={fileLine(file)}
					testid="memory-file-row"
					title={file.path}
				/>
			{:else}
				<p class="py-2 text-body-sm text-muted-foreground" data-testid="memory-files-empty">
					The model has not made any files in this chat yet.
				</p>
			{/each}

			<InfiniteSentinel list={rows} rowClass="h-[4.5rem]" rows={2} testid="memory-files" />
		</MemorySection>

		{#if files.data.more}
			<p class="text-body-sm text-muted-foreground" data-testid="memory-files-more">
				This chat has more files than are listed here.
			</p>
		{/if}
	{/if}
</MemoryFrame>
