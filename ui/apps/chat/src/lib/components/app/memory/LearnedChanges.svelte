<script lang="ts">
	/**
	 * What the daily "Learn from my chats" job changed, with the one thing to do about it: Undo. The SAME component sits on the Memory screen and on the built-in job's
	 * page under Scheduled, so the person can look and undo wherever they are. It shows the newest run that did anything: the lines it added (each with where it came
	 * from), who wrote them (always said, and a different shape when the notes left this computer), and the lines it is not sure about, each a row that opens its own
	 * question. Nothing expands in place, and nothing is written without being shown here first.
	 */
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { getLearned, type LearnedRun, undoLearned } from '#lib/services/memory-learned.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { againstWords, keepWords, learnedLine, newestRun, quoteWords, sourceWords, whyWords, writerWords } from '#lib/utils/memory-learned.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { memoryLinks, whenText } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import ListIcon from 'phosphor-svelte/lib/ListIcon';
	import ArrowCounterClockwiseIcon from 'phosphor-svelte/lib/ArrowCounterClockwiseIcon';
	import CloudArrowUpIcon from 'phosphor-svelte/lib/CloudArrowUpIcon';
	import DesktopIcon from 'phosphor-svelte/lib/DesktopIcon';
	import QuestionIcon from 'phosphor-svelte/lib/QuestionIcon';
	import { onMount } from 'svelte';

	/** `scheduled`: shown on the built-in job's page, so a proposal opened from here returns here */
	let { from }: { from?: 'scheduled' } = $props();

	const learned = createMemoryLoad(getLearned);
	let busy = $state(false);
	let message = $state('');
	let isError = $state(false);

	const run = $derived<LearnedRun | null>(learned.data ? newestRun(learned.data) : null);
	const pending = $derived(learned.data?.pending ?? []);

	onMount(() => void learned.load());

	async function undo(target: LearnedRun): Promise<void> {
		busy = true;
		message = '';

		try {
			await undoLearned(target.run);
			message = 'Undone. Your notes are back to what they were before this run.';
			isError = false;
			await learned.load();
		} catch (error) {
			message = describeError(error);
			isError = true;
		} finally {
			busy = false;
		}
	}
</script>

<div class="flex flex-col gap-6" data-testid="learned">
	{#if learned.view === 'error'}
		<LoadError onretry={() => learned.retry()} testid="learned" what="what was learned" />
	{:else if learned.view === 'loading' || !learned.data}
		<div aria-busy="true" data-testid="learned-loading">
			<SkeletonRows count={3} gapClass="gap-2" rowClass="h-11 rounded-md" />
		</div>
	{:else}
		<p class="text-body-sm text-muted-foreground" data-testid="learned-summary">{learnedLine(learned.data)}</p>

		{#if run}
			<section class="flex flex-col gap-3" data-kind={run.kind} data-run={run.run} data-testid="learned-run">
				<div class="flex flex-wrap items-center justify-between gap-3">
					<p
						class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-caption {run.external ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'}"
						data-external={String(run.external)}
						data-testid="learned-writer"
					>
						{#if run.external}<CloudArrowUpIcon size={14} />{:else}<DesktopIcon size={14} />{/if}
						{writerWords(run)}
					</p>

					{#if run.wrote && !run.undone}
						<ActionButton busy={busy} busyLabel="Undoing..." data-testid="learned-undo" disabled={busy} onclick={() => undo(run)} size="default" variant="outline" verb="Undo" />
					{:else if run.undone}
						<p class="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-caption text-muted-foreground" data-testid="learned-undone">
							<ArrowCounterClockwiseIcon size={14} />
							Undone {whenText(run.undone * 1000)}
						</p>
					{/if}
				</div>

				{#if run.added.length}
					<ul class="flex flex-col" data-testid="learned-added">
						{#each run.added as line (line.id)}
							<li class="border-b border-border py-2" data-line={line.id}>
								<p class="text-body-sm" data-testid="learned-line">{line.text}</p>

								<p class="text-caption text-muted-foreground">{sourceWords(line)}
									{#if line.chat}<a class="underline" data-testid="learned-chat-link" href={memoryLinks.chat(line.chat)}>Open the chat</a>{/if}
								</p>

								<p class="text-caption text-muted-foreground" data-testid="learned-quote">{quoteWords(line)}</p>
							</li>
						{/each}
					</ul>
				{:else if run.removed.length}
					<ul class="flex flex-col" data-testid="learned-removed">
						{#each run.removed as line (line.id)}
							<li class="border-b border-border py-2" data-line={line.id}>
								<p class="text-body-sm" data-testid="learned-removed-line">Removed: {line.text}</p>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="text-body-sm text-muted-foreground" data-testid="learned-none-added">This run added nothing.</p>
				{/if}

				{#if run.full}
					<p class="text-body-sm text-destructive" data-testid="learned-full">What Margin knows about you is full, so nothing was added. Remove some lines below, then the lines waiting can be used.</p>
				{/if}
			</section>
		{/if}

		{#if pending.length}
			<section class="flex flex-col gap-1" data-testid="learned-pending">
				<h2 class="text-label font-medium text-muted-foreground">To decide</h2>

				{#each pending as item (item.run + item.proposal.id)}
					<HomeRow
						data={{ 'data-pid': item.proposal.id, 'data-run': item.run }}
						icon={QuestionIcon}
						onopen={() => goto(memoryLinks.proposal(item.run, item.proposal.id, from === 'scheduled'))}
						status={{ icon: QuestionIcon, text: 'To decide', tone: 'attention' }}
						subtitle={item.proposal.against ? `${againstWords(item.proposal.against.file)}: ${item.proposal.against.line}` : whyWords(item.proposal)}
						testid="learned-proposal-row"
						title={item.proposal.text}
					/>
				{/each}
			</section>
		{/if}

		<section class="flex flex-col gap-1" data-testid="learned-lines-section">
			<HomeRow
				icon={ListIcon}
				onopen={() => goto(memoryLinks.learnedLines())}
				subtitle={`${learned.data.lines.length} line${learned.data.lines.length === 1 ? '' : 's'} · ${learned.data.file.chars.toLocaleString()} of ${learned.data.file.max.toLocaleString()} characters`}
				testid="learned-lines-row"
				title="What Margin knows about you"
			/>

			<p class="text-caption text-muted-foreground" data-testid="learned-keep">{keepWords(learned.data.keepRuns)}</p>
		</section>

		{#if !run && !pending.length}
			<p class="text-body-sm text-muted-foreground" data-testid="learned-empty">
				Nothing has been learned from your chats yet. Once the "Learn from my chats" task is approved on the Scheduled page it looks at the notes of the chats you used in the last 14 days, once a day, when the model is idle.
			</p>
		{/if}

		{#if message}<p class="text-body-sm {isError ? 'text-destructive' : 'text-muted-foreground'}" data-testid="learned-message">{message}</p>{/if}
	{/if}
</div>
