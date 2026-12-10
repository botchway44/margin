<script lang="ts">
	/**
	 * The Memory page: what Margin remembers, as three short lists. Your own notes (every chat), scheduled tasks that belong to no chat, and the chats that
	 * have something stored. A row is a title and one short line; clicking opens its own page (nothing expands here). The chats load a page at a time.
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import MemorySection from './MemorySection.svelte';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { getLearned, type Learned } from '#lib/services/memory-learned.service.ts';
	import {
		chatsPage,
		getAbout,
		type MemoryAbout,
		type MemoryChatRow
	} from '#lib/services/memory-page.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';
	import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';
	import { learnedLine, pendingCount } from '#lib/utils/memory-learned.ts';
	import { chatLine, chatTitle, MEMORY_PAGE_SIZE, memoryLinks } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import ChatCircleIcon from 'phosphor-svelte/lib/ChatCircleIcon';
	import ClockIcon from 'phosphor-svelte/lib/ClockIcon';
	import NotePencilIcon from 'phosphor-svelte/lib/NotePencilIcon';
	import QuestionIcon from 'phosphor-svelte/lib/QuestionIcon';
	import SparkleIcon from 'phosphor-svelte/lib/SparkleIcon';
	import { onMount } from 'svelte';

	let about = $state<MemoryAbout | null>(null);
	/** what the daily consolidation learned; null when this store has none (the row is then not shown) */
	let learned = $state<Learned | null>(null);
	/** why the learned row could not be read (the rest of the page still works); empty when it could */
	let learnedProblem = $state('');
	let failed = $state(false);
	let message = $state('');
	const chats = new InfiniteList<MemoryChatRow>(
		(cursor) => chatsPage(cursor, MEMORY_PAGE_SIZE),
		(row) => row.id,
		(row) => row.modified
	);

	const gate = createLoadGate(() => ({
		count: (about?.notes.length ?? 0) + chats.items.length,
		failed,
		loaded: about !== null && chats.loaded
	}));

	/** the learned row is extra: when it cannot be read the page still loads, and says so instead of hiding the row without a word */
	async function readLearned(): Promise<Learned | null> {
		learnedProblem = '';

		try {
			return await getLearned();
		} catch (error) {
			learnedProblem = describeError(error);

			return null;
		}
	}

	async function load(): Promise<void> {
		try {
			const [answer, found] = await Promise.all([getAbout(), readLearned(), chats.loadFirst()]);

			about = answer;
			learned = found;
			failed = chats.error !== null;
			message = chats.error ?? '';
		} catch (error) {
			failed = true;
			message = describeError(error);
		}
	}

	onMount(() => void load());
</script>

<MemoryFrame
	subtitle="What Margin remembers about you and your chats."
	testid="memory-page"
	title="Memory"
>
	{#if gate.view === 'error'}
		<LoadError onretry={() => gate.retry(load)} testid="memory" what="your memory" />
	{:else if gate.view === 'loading' || !about}
		<div aria-busy="true" data-testid="memory-loading">
			<SkeletonRows
				count={4}
				gapClass="gap-0"
				rowClass="h-[4.5rem] rounded-none border-b border-border"
			/>
		</div>
	{:else}
		<MemorySection testid="memory-about" title="About you (every chat)">
			{#each about.notes as note (note.key)}
				<HomeRow
					data={{ 'data-key': note.key }}
					icon={NotePencilIcon}
					onopen={() => goto(memoryLinks.about(note.key))}
					subtitle={note.line}
					testid="memory-about-row"
					title={note.title}
				/>
			{/each}
		</MemorySection>

		{#if learned}
			<MemorySection testid="memory-learned-section" title="Learned from your chats">
				<HomeRow
					icon={SparkleIcon}
					onopen={() => goto(memoryLinks.learned())}
					status={pendingCount(learned) ? { icon: QuestionIcon, text: 'To decide', tone: 'attention' } : undefined}
					subtitle={learnedLine(learned)}
					testid="memory-learned-row"
					title="What Margin learned about you"
				/>
			</MemorySection>
		{/if}

		{#if learnedProblem}
			<MemorySection testid="memory-learned-section" title="Learned from your chats">
				<p class="text-body-sm text-muted-foreground" data-testid="memory-learned-error">
					Margin could not read what it learned about you. {learnedProblem}
					<button class="underline" data-testid="memory-learned-retry" onclick={() => void load()} type="button">Try again</button>
				</p>
			</MemorySection>
		{/if}

		{#if about.jobs.length}
			<MemorySection testid="memory-jobs" title="Scheduled tasks with no chat">
				{#each about.jobs as job (job.id)}
					<HomeRow
						data={{ 'data-job': job.id }}
						icon={ClockIcon}
						onopen={() => goto(`${resolve(ROUTES.SCHEDULED)}/${job.id}`)}
						subtitle={job.line}
						testid="memory-job-row"
						title={job.name}
					/>
				{/each}
			</MemorySection>
		{/if}

		<MemorySection testid="memory-chats" title="Chats">
			{#each chats.items as chat (chat.id)}
				<HomeRow
					data={{ 'data-chat': chat.id }}
					icon={ChatCircleIcon}
					onopen={() => goto(memoryLinks.chat(chat.id))}
					subtitle={chatLine(chat)}
					testid="memory-chat-row"
					title={chatTitle(chat.name)}
				/>
			{:else}
				<p class="py-2 text-body-sm text-muted-foreground" data-testid="memory-chats-empty">
					No chat has anything stored yet. A chat shows up here once it has notes or has been
					compacted.
				</p>
			{/each}

			<InfiniteSentinel list={chats} rowClass="h-[4.5rem]" rows={2} testid="memory-chats" />
		</MemorySection>
	{/if}

	{#if failed && gate.view !== 'error'}<p
			class="text-body-sm text-destructive"
			data-testid="memory-note"
		>
			{message}
		</p>{/if}
</MemoryFrame>
