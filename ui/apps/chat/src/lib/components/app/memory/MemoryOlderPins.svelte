<script lang="ts">
	/**
	 * The pins the cap moved out of a chat's list (docs/plans/pins.md section 7): nothing is deleted when the list is full, so they are here, and a row
	 * opens the pin's own page, where it can be put back. Nothing expands here.
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import MemorySection from './MemorySection.svelte';
	import PinAutoIcon from './PinAutoIcon.svelte';
	import PinHandIcon from './PinHandIcon.svelte';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { getChat } from '#lib/services/memory-page.service.ts';
	import { type PinRecord, readPinsPage } from '#lib/services/pins-page.service.ts';
	import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { chatTitle, localPage, memoryLinks } from '#lib/utils/memory-page.ts';
	import { pinSourceLine } from '#lib/utils/memory-pins.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { onMount } from 'svelte';

	let { id }: { id: string } = $props();

	const pins = createMemoryLoad(() => readPinsPage(id));
	const chat = createMemoryLoad(() => getChat(id));
	const rows = new InfiniteList<PinRecord>(
		async (cursor) => localPage(pins.data?.older ?? [], cursor),
		(pin) => pin.id
	);

	onMount(async () => {
		void chat.load();
		await pins.load();
		await rows.loadFirst();
	});
</script>

<MemoryFrame
	crumbs={[
		{ href: memoryLinks.list(), label: 'Memory' },
		{ href: memoryLinks.chat(id), label: chatTitle(chat.data?.name ?? null) },
		{ label: 'Older pins' }
	]}
	subtitle="Pins that made room for newer ones. Open one to put it back."
	testid="memory-older"
	title="Older pins"
>
	{#if pins.view === 'error'}
		<LoadError onretry={() => pins.retry()} testid="memory-older" what="the older pins" />
	{:else if pins.view === 'loading' || !pins.data}
		<div aria-busy="true" data-testid="memory-older-loading">
			<SkeletonRows
				count={3}
				gapClass="gap-0"
				rowClass="h-[4.5rem] rounded-none border-b border-border"
			/>
		</div>
	{:else}
		<MemorySection testid="memory-older-list" title="Moved out to make room">
			{#each rows.items as pin (pin.id)}
				<HomeRow
					data={{ 'data-pin': pin.id }}
					icon={pin.kind === 'hand' ? PinHandIcon : PinAutoIcon}
					onopen={() => goto(memoryLinks.pin(id, pin.id))}
					subtitle={pinSourceLine(pin)}
					testid="memory-older-row"
					title={pin.text}
				/>
			{:else}
				<p class="py-2 text-body-sm text-muted-foreground" data-testid="memory-older-empty">
					No pin has been moved out of this chat's list.
				</p>
			{/each}

			<InfiniteSentinel list={rows} rowClass="h-[4.5rem]" rows={2} testid="memory-older" />
		</MemorySection>
	{/if}
</MemoryFrame>
