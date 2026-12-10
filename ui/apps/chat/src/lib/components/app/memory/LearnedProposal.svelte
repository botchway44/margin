<script lang="ts">
	/**
	 * One line the consolidation is not sure about, because it says something different from what you already have. It was NOT written. One question: which one is right?
	 * "Use the new line" writes it as a change you can undo (and replaces the old line only when that line is in the notes Margin keeps for you); "Keep what I have" leaves
	 * your notes alone and is remembered, so the same line is not offered again.
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { answerLearned, getLearned } from '#lib/services/memory-learned.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { againstWords, sourceWords } from '#lib/utils/memory-learned.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { memoryLinks } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { onMount } from 'svelte';

	let { pid, run }: { pid: string; run: string } = $props();

	const learned = createMemoryLoad(getLearned);
	let busy = $state(false);
	let message = $state('');

	const proposal = $derived(learned.data?.pending.find((p) => p.run === run && p.proposal.id === pid)?.proposal ?? null);

	onMount(() => void learned.load());

	async function answer(choice: 'use' | 'keep'): Promise<void> {
		busy = true;
		message = '';

		try {
			await answerLearned(run, pid, choice);
			await goto(memoryLinks.learned());
		} catch (error) {
			message = describeError(error);
			busy = false;
		}
	}
</script>

<MemoryFrame
	crumbs={[{ href: memoryLinks.list(), label: 'Memory' }, { href: memoryLinks.learned(), label: 'Learned from your chats' }, { label: 'To decide' }]}
	subtitle="Margin did not write this line, because it says something different from what you have."
	testid="memory-proposal"
	title="Which one is right?"
>
	{#if learned.view === 'error'}
		<LoadError onretry={() => learned.retry()} testid="memory-proposal" what="this line" />
	{:else if learned.view === 'loading' || !learned.data}
		<div aria-busy="true" data-testid="memory-proposal-loading">
			<SkeletonRows count={3} gapClass="gap-2" rowClass="h-11 rounded-md" />
		</div>
	{:else if !proposal}
		<p class="text-body-sm text-muted-foreground" data-testid="memory-proposal-gone">
			This line was already answered, or its run was undone. <a class="underline" href={memoryLinks.learned()}>Back to what was learned</a>
		</p>
	{:else}
		<div class="flex flex-col gap-4">
			<div class="flex flex-col gap-1" data-testid="proposal-old">
				<h2 class="text-label font-medium text-muted-foreground">What you have</h2>

				<p class="text-body-sm">{proposal.against.line}</p>

				<p class="text-caption text-muted-foreground">{againstWords(proposal.against.file)}</p>
			</div>

			<div class="flex flex-col gap-1" data-testid="proposal-new">
				<h2 class="text-label font-medium text-muted-foreground">What a recent chat says</h2>

				<p class="text-body-sm">{proposal.text}</p>

				<p class="text-caption text-muted-foreground">{sourceWords(proposal.scope)}: "{proposal.quote}"</p>
			</div>

			<div class="flex flex-wrap gap-3">
				<Button class="max-lg:min-h-11" data-testid="proposal-use" disabled={busy} onclick={() => answer('use')}>Use the new line</Button>

				<Button class="max-lg:min-h-11" data-testid="proposal-keep" disabled={busy} onclick={() => answer('keep')} variant="outline">Keep what I have</Button>
			</div>

			{#if message}<p class="text-body-sm text-destructive" data-testid="proposal-message">{message}</p>{/if}
		</div>
	{/if}
</MemoryFrame>
