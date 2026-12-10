<script lang="ts">
	/**
	 * One chat's memory: its pins first (rows that open the pin's page, and one row for the older pins), what is remembered in it (rows that open a plain text
	 * page) and its stored parts, oldest first (rows that open the part).
	 * Nothing expands here and nothing is edited here: the Memory page shows what exists, and only your own notes have an editor.
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import MemorySection from './MemorySection.svelte';
	import PinAutoIcon from './PinAutoIcon.svelte';
	import PinHandIcon from './PinHandIcon.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { getChat, getFiles, type MemoryPart } from '#lib/services/memory-page.service.ts';
	import { readPinsPage } from '#lib/services/pins-page.service.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { chatTitle, filesLine, localPage, memoryLinks, partLine } from '#lib/utils/memory-page.ts';
	import { olderPinsLine, pinCountLine, pinSourceLine } from '#lib/utils/memory-pins.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import ArchiveIcon from 'phosphor-svelte/lib/ArchiveIcon';
	import FilesIcon from 'phosphor-svelte/lib/FilesIcon';
	import FileTextIcon from 'phosphor-svelte/lib/FileTextIcon';
	import NotebookIcon from 'phosphor-svelte/lib/NotebookIcon';
	import NotePencilIcon from 'phosphor-svelte/lib/NotePencilIcon';
	import { onMount } from 'svelte';

	let { id }: { id: string } = $props();

	const chat = createMemoryLoad(() => getChat(id));
	// the pins come from the store's own pins read, so the count here is the count the prompt block and the Context row say
	const pins = createMemoryLoad(() => readPinsPage(id));
	// the files the model made here: one row that opens the Files page, shown only when there are some (a failed read just leaves the row out)
	const files = createMemoryLoad(() => getFiles(id));
	// a long history is shown a page at a time, like every long list
	const parts = new InfiniteList<MemoryPart>(
		async (cursor) => localPage(chat.data?.parts ?? [], cursor),
		(part) => part.id
	);

	onMount(async () => {
		void pins.load();
		void files.load();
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
		<MemorySection
			testid="memory-pins"
			title={pins.data
				? `Pins (${pinCountLine(pins.data.counts.active, pins.data.counts.max)})`
				: 'Pins'}
		>
			{#if pins.view === 'error'}
				<LoadError onretry={() => pins.retry()} testid="memory-pins-load" what="the pins" />
			{:else if pins.data}
				{#each pins.data.pins as pin (pin.id)}
					<HomeRow
						data={{ 'data-kind': pin.kind, 'data-pin': pin.id }}
						icon={pin.kind === 'hand' ? PinHandIcon : PinAutoIcon}
						onopen={() => goto(memoryLinks.pin(id, pin.id))}
						subtitle={pinSourceLine(pin)}
						testid="memory-pin-row"
						title={pin.text}
					/>
				{:else}
					<p class="py-2 text-body-sm text-muted-foreground" data-testid="memory-pins-empty">
						Nothing is pinned in this chat yet. Type /pin and the words to pin something.
					</p>
				{/each}

				{#if pins.data.counts.older > 0}
					<HomeRow
						icon={ArchiveIcon}
						onopen={() => goto(memoryLinks.olderPins(id))}
						subtitle="Moved out to make room"
						testid="memory-older-pins-row"
						title={olderPinsLine(pins.data.counts.older)}
					/>
				{/if}
			{:else}
				<div aria-busy="true" data-testid="memory-pins-loading">
					<SkeletonRows
						count={2}
						gapClass="gap-0"
						rowClass="h-[4.5rem] rounded-none border-b border-border"
					/>
				</div>
			{/if}
		</MemorySection>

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

		{#if files.data && files.data.files.length > 0}
			<MemorySection testid="memory-work-files" title="Files the model made">
				<HomeRow
					icon={FileTextIcon}
					onopen={() => goto(memoryLinks.files(id))}
					subtitle="Each file keeps its earlier versions"
					testid="memory-files-row"
					title={filesLine(files.data.files)}
				/>
			</MemorySection>
		{/if}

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
