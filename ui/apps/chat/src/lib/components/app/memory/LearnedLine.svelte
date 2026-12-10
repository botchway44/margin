<script lang="ts">
	/**
	 * One line of "what Margin knows about you": the words, where they came from when Margin learned them, and the one thing to do: remove it. Removing is a change of its own,
	 * so the next screen offers Undo; nothing is lost either way (the old file is kept in its history).
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { getLearned, removeLearned } from '#lib/services/memory-learned.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { quoteWords, sourceWords } from '#lib/utils/memory-learned.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { memoryLinks } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { onMount } from 'svelte';

	let { id }: { id: string } = $props();

	const learned = createMemoryLoad(getLearned);
	let busy = $state(false);
	let message = $state('');

	const item = $derived(learned.data?.lines.find((line) => line.id === id) ?? null);

	onMount(() => void learned.load());

	async function remove(): Promise<void> {
		busy = true;
		message = '';

		try {
			await removeLearned(id);
			await goto(memoryLinks.learned());
		} catch (error) {
			message = describeError(error);
			busy = false;
		}
	}
</script>

<MemoryFrame
	crumbs={[
		{ href: memoryLinks.list(), label: 'Memory' },
		{ href: memoryLinks.learned(), label: 'Learned from your chats' },
		{ href: memoryLinks.learnedLines(), label: 'What Margin knows about you' },
		{ label: 'One line' }
	]}
	subtitle="Every chat starts with this line until you remove it."
	testid="memory-learned-line"
	title="Remove this line?"
>
	{#if learned.view === 'error'}
		<LoadError onretry={() => learned.retry()} testid="memory-learned-line" what="this line" />
	{:else if learned.view === 'loading' || !learned.data}
		<div aria-busy="true" data-testid="memory-learned-line-loading">
			<SkeletonRows count={2} gapClass="gap-2" rowClass="h-11 rounded-md" />
		</div>
	{:else if !item}
		<p class="text-body-sm text-muted-foreground" data-testid="memory-learned-line-gone">
			This line is already gone. <a class="underline" href={memoryLinks.learned()}>Back to what was learned</a>
		</p>
	{:else}
		<div class="flex flex-col gap-4">
			<p class="text-body-sm" data-testid="line-text">{item.text}</p>

			{#if item.chat}
				<p class="text-caption text-muted-foreground" data-testid="line-source">
					{sourceWords(item)}.
					<a class="underline" data-testid="line-chat-link" href={memoryLinks.chat(item.chat)}>Open the chat</a>
				</p>

				{#if item.quote}<p class="text-caption text-muted-foreground" data-testid="line-quote">{quoteWords({ own: item.own, quote: item.quote })}</p>{/if}
			{:else}
				<p class="text-caption text-muted-foreground" data-testid="line-source">Kept by you.</p>
			{/if}

			<div class="flex flex-wrap gap-3">
				<ActionButton busy={busy} busyLabel="Removing..." data-testid="line-remove" disabled={busy} onclick={remove} label="Remove this line" size="default" variant="outline" verb="remove" />
			</div>

			{#if message}<p class="text-body-sm text-destructive" data-testid="line-message">{message}</p>{/if}
		</div>
	{/if}
</MemoryFrame>
