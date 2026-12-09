<script lang="ts">
	/**
	 * One stored part of a chat: its page as plain text (the same text the model reads, with the actions the tools took) and ONE way on: the exact words.
	 * A group has no exact words of its own, so it has no button.
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { getPart } from '#lib/services/memory-page.service.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { chatTitle, memoryLinks, partLine } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { onMount } from 'svelte';

	let { id, nid }: { id: string; nid: string } = $props();

	const part = createMemoryLoad(() => getPart(id, nid));

	onMount(() => void part.load());
</script>

<MemoryFrame
	crumbs={[
		{ href: memoryLinks.list(), label: 'Memory' },
		{ href: memoryLinks.chat(id), label: chatTitle(part.data?.chatName ?? null) },
		{ label: part.data?.title ?? 'Stored part' }
	]}
	subtitle={part.data ? partLine(part.data) : ''}
	testid="memory-part"
	title={part.data?.title ?? 'Stored part'}
>
	{#snippet trailing()}
		{#if part.data?.words}
			<Button
				class="max-md:min-h-11"
				data-testid="memory-exact-words"
				onclick={() => goto(memoryLinks.words(id, nid))}
				size="sm"
				variant="outline">Open the exact words</Button
			>
		{/if}
	{/snippet}

	{#if part.missing}
		<p class="text-body-sm text-muted-foreground" data-testid="memory-part-gone">
			This stored part is gone. <a class="underline" href={memoryLinks.chat(id)}
				>Back to the chat's memory</a
			>
		</p>
	{:else if part.view === 'error'}
		<LoadError onretry={() => part.retry()} testid="memory-part" what="this stored part" />
	{:else if part.view === 'loading' || !part.data}
		<div aria-busy="true" data-testid="memory-part-loading">
			<SkeletonRows count={5} gapClass="gap-2" rowClass="h-6 rounded-md" />
		</div>
	{:else}
		<div class="text-body-sm break-words whitespace-pre-wrap" data-testid="memory-part-text">
			{part.data.text}
		</div>
	{/if}
</MemoryFrame>
