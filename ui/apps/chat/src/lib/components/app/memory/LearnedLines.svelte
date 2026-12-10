<script lang="ts">
	/**
	 * Every line of "what Margin knows about you" (me/notes.md), one row each. The file cannot be typed into, so this list is how a line is taken out: a row opens its own page
	 * with one question (remove it?). Nothing expands here and nothing is removed from the list itself.
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { getLearned } from '#lib/services/memory-learned.service.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { memoryLinks } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import NotePencilIcon from 'phosphor-svelte/lib/NotePencilIcon';
	import { onMount } from 'svelte';

	const learned = createMemoryLoad(getLearned);

	onMount(() => void learned.load());
</script>

<MemoryFrame
	crumbs={[{ href: memoryLinks.list(), label: 'Memory' }, { href: memoryLinks.learned(), label: 'Learned from your chats' }, { label: 'What Margin knows about you' }]}
	subtitle="Every chat starts with these lines. Open one to see where it came from, or to remove it."
	testid="memory-learned-lines"
	title="What Margin knows about you"
>
	{#if learned.view === 'error'}
		<LoadError onretry={() => learned.retry()} testid="memory-learned-lines" what="these lines" />
	{:else if learned.view === 'loading' || !learned.data}
		<div aria-busy="true" data-testid="memory-learned-lines-loading">
			<SkeletonRows count={4} gapClass="gap-2" rowClass="h-11 rounded-md" />
		</div>
	{:else}
		<p class="text-caption text-muted-foreground" data-testid="learned-lines-count">
			{learned.data.file.chars.toLocaleString()} of {learned.data.file.max.toLocaleString()} characters used.
		</p>

		{#if learned.data.lines.length}
			<div class="flex flex-col gap-1" data-testid="learned-lines">
				{#each learned.data.lines as item (item.id)}
					<HomeRow
						data={{ 'data-line': item.id }}
						icon={NotePencilIcon}
						onopen={() => goto(memoryLinks.learnedLine(item.id))}
						subtitle={item.chat ? `From the chat "${item.chatName || 'you deleted'}"` : 'Kept by you'}
						testid="learned-line-row"
						title={item.text}
					/>
				{/each}
			</div>
		{:else}
			<p class="text-body-sm text-muted-foreground" data-testid="learned-lines-empty">Nothing is kept yet.</p>
		{/if}
	{/if}
</MemoryFrame>
