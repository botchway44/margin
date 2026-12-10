<script lang="ts">
	/**
	 * One line the consolidation did not write: it says something different from what you already have, or only the notes of a chat say it, or it was learned inside a project.
	 * One question: use it or not? The page says why, and shows the words and the chat it came from.
	 * "Use the new line" writes it as a change you can undo (and replaces the old line only when that line is in the notes Margin keeps for you); "Keep what I have" leaves
	 * your notes alone and is remembered, so the same line is not offered again.
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { answerLearned, getLearned } from '#lib/services/memory-learned.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { againstWords, sourceWords, whyWords } from '#lib/utils/memory-learned.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { memoryLinks } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { ROUTES } from '#lib/constants/routes.constants.ts';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';

	let { pid, run }: { pid: string; run: string } = $props();

	const learned = createMemoryLoad(getLearned);
	let busy = $state(false);
	let message = $state('');

	/** opened from the built-in job's page under Scheduled: the way back goes there */
	const fromScheduled = $derived(cameFromScheduled(page.url));

	/** the app routes by the `#` part of the address, so the question mark may sit in the hash, not in the search */
	function cameFromScheduled(url: { hash: string; searchParams: { get: (key: string) => string | null } }): boolean {
		return url.searchParams.get('from') === 'scheduled' || /[?&]from=scheduled\b/.test(url.hash) || (typeof location !== 'undefined' && /[?&]from=scheduled\b/.test(location.hash));
	}
	const back = $derived(
		fromScheduled && learned.data?.job
			? { href: resolve(ROUTES.SCHEDULED_JOB, { id: learned.data.job.id }), label: 'Learn from my chats' }
			: { href: memoryLinks.learned(), label: 'Learned from your chats' }
	);

	const proposal = $derived(learned.data?.pending.find((p) => p.run === run && p.proposal.id === pid)?.proposal ?? null);

	onMount(() => void learned.load());

	async function answer(choice: 'use' | 'keep'): Promise<void> {
		busy = true;
		message = '';

		try {
			await answerLearned(run, pid, choice);
			await goto(back.href);
		} catch (error) {
			message = describeError(error);
			busy = false;
		}
	}
</script>

<MemoryFrame
	crumbs={fromScheduled ? [{ href: resolve(ROUTES.SCHEDULED), label: 'Scheduled' }, { href: back.href, label: back.label }, { label: 'To decide' }] : [{ href: memoryLinks.list(), label: 'Memory' }, { href: memoryLinks.learned(), label: 'Learned from your chats' }, { label: 'To decide' }]}
	subtitle={proposal ? whyWords(proposal) : 'Margin did not write this line.'}
	testid="memory-proposal"
	title={proposal?.against ? 'Which one is right?' : 'Use this line?'}
>
	{#if learned.view === 'error'}
		<LoadError onretry={() => learned.retry()} testid="memory-proposal" what="this line" />
	{:else if learned.view === 'loading' || !learned.data}
		<div aria-busy="true" data-testid="memory-proposal-loading">
			<SkeletonRows count={3} gapClass="gap-2" rowClass="h-11 rounded-md" />
		</div>
	{:else if !proposal}
		<p class="text-body-sm text-muted-foreground" data-testid="memory-proposal-gone">
			This line was already answered, or its run was undone. <a class="underline" href={back.href}>Back to what was learned</a>
		</p>
	{:else}
		<div class="flex flex-col gap-4">
			{#if proposal.against}
				<div class="flex flex-col gap-1" data-testid="proposal-old">
					<h2 class="text-label font-medium text-muted-foreground">What you have</h2>

					<p class="text-body-sm">{proposal.against.line}</p>

					<p class="text-caption text-muted-foreground">{againstWords(proposal.against.file)}</p>
				</div>
			{/if}

			<div class="flex flex-col gap-1" data-testid="proposal-new">
				<h2 class="text-label font-medium text-muted-foreground">What a recent chat says</h2>

				<p class="text-body-sm" data-testid="proposal-text">{proposal.text}</p>

				<p class="text-caption text-muted-foreground" data-testid="proposal-source">
					{sourceWords(proposal)}.
					{#if proposal.chat}<a class="underline" data-testid="proposal-chat-link" href={memoryLinks.chat(proposal.chat)}>Open the chat</a>{/if}
				</p>

				<p class="text-caption text-muted-foreground" data-testid="proposal-quote">Its notes said: "{proposal.quote}"</p>
			</div>

			{#if proposal.against && proposal.against.file !== 'notes.md'}
				<p class="text-body-sm text-muted-foreground" data-testid="proposal-stays">
					"Use the new line" adds it to what Margin knows about you. {againstWords(proposal.against.file)} is yours to edit, so the old line stays there unless you change it
					<a class="underline" data-testid="proposal-edit-link" href={memoryLinks.about(proposal.against.file === 'rules.md' ? 'rules' : 'progress')}>in your {proposal.against.file === 'rules.md' ? 'rules' : 'progress'}</a>.
				</p>
			{/if}

			<div class="flex flex-wrap gap-3">
				<Button class="max-lg:min-h-11" data-testid="proposal-use" disabled={busy} onclick={() => answer('use')}>{proposal.against ? 'Use the new line' : 'Use this line'}</Button>

				<Button class="max-lg:min-h-11" data-testid="proposal-keep" disabled={busy} onclick={() => answer('keep')} variant="outline">{proposal.against ? 'Keep what I have' : 'Do not use it'}</Button>
			</div>

			{#if message}<p class="text-body-sm text-destructive" data-testid="proposal-message">{message}</p>{/if}
		</div>
	{/if}
</MemoryFrame>
