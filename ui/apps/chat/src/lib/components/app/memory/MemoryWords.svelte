<script lang="ts">
	/** The exact words of one stored part, word for word, a page at a time (they can be very long). Read only. */
	import MemoryFrame from './MemoryFrame.svelte';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { type MemoryWordsPage, wordsPage } from '#lib/services/memory-page.service.ts';
	import { StoreError } from '#lib/services/store-error.ts';
	import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';
	import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';
	import { chatTitle, memoryLinks } from '#lib/utils/memory-page.ts';
	import { onMount } from 'svelte';

	let { id, nid }: { id: string; nid: string } = $props();

	// a 404 means the words are gone, which is an answer and not a failure of the store
	const pages = new InfiniteList<MemoryWordsPage>(
		(cursor) =>
			wordsPage(id, nid, cursor).catch((error: unknown) => {
				if (error instanceof StoreError && error.status === 404) missing = true;

				throw error;
			}),
		(page) => String(page.offset)
	);
	let failed = $state(false);
	let missing = $state(false);
	let message = $state('');
	const gate = createLoadGate(() => ({ count: pages.items.length, failed, loaded: pages.loaded }));
	const name = $derived(pages.items[0]?.chatName ?? null);
	const total = $derived(pages.items[0]?.total ?? 0);
	const cut = $derived(pages.items[0]?.cut ?? false);

	async function load(): Promise<void> {
		await pages.loadFirst();

		failed = pages.error !== null && !missing;
		message = pages.error ?? '';
	}

	onMount(() => void load());
</script>

<MemoryFrame
	crumbs={[
		{ href: memoryLinks.list(), label: 'Memory' },
		{ href: memoryLinks.chat(id), label: chatTitle(name) },
		{ href: memoryLinks.node(id, nid), label: 'Stored part' },
		{ label: 'Exact words' }
	]}
	subtitle={total
		? cut
			? `The first ${Math.round(total / 1000).toLocaleString()} KB only: this part is longer than the page shows.`
			: `${Math.max(1, Math.round(total / 1000)).toLocaleString()} KB, word for word.`
		: ''}
	testid="memory-words"
	title="The exact words"
>
	{#if missing}
		<p class="text-body-sm text-muted-foreground" data-testid="memory-words-gone">
			The exact words of this part are gone. <a class="underline" href={memoryLinks.node(id, nid)}
				>Back to the stored part</a
			>
		</p>
	{:else if gate.view === 'error'}
		<LoadError onretry={() => gate.retry(load)} testid="memory-words" what="the exact words" />
	{:else if gate.view === 'loading'}
		<div aria-busy="true" data-testid="memory-words-loading">
			<SkeletonRows count={6} gapClass="gap-2" rowClass="h-6 rounded-md" />
		</div>
	{:else}
		<div class="text-body-sm break-words whitespace-pre-wrap" data-testid="memory-words-text">
			{#each pages.items as page (page.offset)}<span>{page.text}</span>{/each}
		</div>

		<InfiniteSentinel list={pages} rowClass="h-6" rows={2} testid="memory-words" />

		{#if failed}<p class="text-body-sm text-destructive" data-testid="memory-note">
				{message}
			</p>{/if}
	{/if}
</MemoryFrame>
