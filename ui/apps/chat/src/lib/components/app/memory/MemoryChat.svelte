<script lang="ts">
	/**
	 * One chat's memory: what is remembered in it (rows that open a plain text page) and its stored parts, oldest first (rows that open the part).
	 * Nothing expands here and nothing is edited here: the Memory page shows what exists, and only your own notes have an editor.
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import MemorySection from './MemorySection.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { getChat, type MemoryPart } from '#lib/services/memory-page.service.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { chatTitle, localPage, memoryLinks, partLine } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import FilesIcon from 'phosphor-svelte/lib/FilesIcon';
	import NotebookIcon from 'phosphor-svelte/lib/NotebookIcon';
	import NotePencilIcon from 'phosphor-svelte/lib/NotePencilIcon';
	import { onMount } from 'svelte';

	let { id }: { id: string } = $props();

	const chat = createMemoryLoad(() => getChat(id));
	// a long history is shown a page at a time, like every long list
	const parts = new InfiniteList<MemoryPart>(
		async (cursor) => localPage(chat.data?.parts ?? [], cursor),
		(part) => part.id
	);

	onMount(async () => {
		await chat.load();
		await parts.loadFirst();
	});
</script>

<MemoryFrame
	crumbs={[
		{ href: memoryLinks.list(), label: 'Memory' },
		{ label: chatTitle(chat.data?.name ?? null) }
	]}
	subtitle={chat.data && !chat.data.name
		? 'The chat is gone. What it remembered is still here.'
		: ''}
	testid="memory-chat"
	title={chat.data ? chatTitle(chat.data.name) : 'This chat'}
>
	{#snippet trailing()}
		{#if chat.data?.name}
			<Button
				class="max-md:min-h-11"
				data-testid="memory-open-chat"
				onclick={() => goto(RouterService.chat(id))}
				size="sm"
				variant="outline">Open the chat</Button
			>
		{/if}
	{/snippet}

	{#if chat.missing}
		<p class="text-body-sm text-muted-foreground" data-testid="memory-chat-gone">
			Nothing is stored for this chat. <a class="underline" href={memoryLinks.list()}
				>Back to Memory</a
			>
		</p>
	{:else if chat.view === 'error'}
		<LoadError onretry={() => chat.retry()} testid="memory-chat" what="this chat's memory" />
	{:else if chat.view === 'loading' || !chat.data}
		<div aria-busy="true" data-testid="memory-chat-loading">
			<SkeletonRows
				count={4}
				gapClass="gap-0"
				rowClass="h-[4.5rem] rounded-none border-b border-border"
			/>
		</div>
	{:else}
		<MemorySection testid="memory-remembered" title="Remembered in this chat">
			{#each chat.data.remembered as note (note.key)}
				<HomeRow
					data={{ 'data-key': note.key }}
					icon={note.key === 'notebook' ? NotebookIcon : NotePencilIcon}
					onopen={() => goto(memoryLinks.note(id, note.key))}
					subtitle={note.line}
					testid="memory-note-row"
					title={note.title}
				/>
			{:else}
				<p class="py-2 text-body-sm text-muted-foreground" data-testid="memory-remembered-empty">
					Nothing has been written down for this chat yet.
				</p>
			{/each}
		</MemorySection>

		<MemorySection testid="memory-parts" title="Stored parts (oldest first)">
			{#each parts.items as part (part.id)}
				<HomeRow
					data={{ 'data-part': part.id }}
					icon={FilesIcon}
					onopen={() => goto(memoryLinks.node(id, part.id))}
					subtitle={partLine(part)}
					testid="memory-part-row"
					title={part.title}
				/>
			{:else}
				<p class="py-2 text-body-sm text-muted-foreground" data-testid="memory-parts-empty">
					This chat has not been compacted yet, so nothing is stored in parts.
				</p>
			{/each}

			<InfiniteSentinel list={parts} rowClass="h-[4.5rem]" rows={2} testid="memory-parts" />
		</MemorySection>
	{/if}
</MemoryFrame>
