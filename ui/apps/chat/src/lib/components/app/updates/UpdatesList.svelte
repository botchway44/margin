<script lang="ts">
	import { describeError } from '#lib/services/store-error.ts';
	/** The Updates page: what scheduled tasks found or finished, newest first. A click opens the chat of the run that made it. */
	import Hint from '#lib/components/app/misc/Hint.svelte';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import { openUpdateTarget } from '#lib/services/update-nav.ts';
	import { clearUpdates, markUpdatesRead, type UpdateItem } from '#lib/services/updates.service.ts';
	import { updatesStore } from '#lib/stores/updates.svelte.ts';
	import { when } from '#lib/utils/schedule-tool.ts';
	import { useKeepScroll } from '#lib/utils/keep-scroll.ts';
	import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';
	import { isFailure, sortUpdates } from '#lib/utils/updates-list.ts';
	import { LIST_ROW_CLASS, LIST_ROW_GUTTER_CLASS, ROW_AFFORDANCE_CLASS } from '#lib/constants/css-classes.constants.ts';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
	import DotsThreeIcon from 'phosphor-svelte/lib/DotsThreeIcon';
	import { onMount } from 'svelte';

	useKeepScroll('updates');

	let busy = $state(false);
	let note = $state('');

	const MENU_CLOSE_MS = 250;

	const items = $derived(sortUpdates(updatesStore.items));
	// the store counts every unread update, not only the pages loaded
	const unread = $derived(updatesStore.unread);

	const FAILURE_LABEL: Partial<Record<UpdateItem['kind'], string>> = { missed: 'Missed', problem: 'Failed', skipped: 'Not run' };

	const FAILURE_HINT: Partial<Record<UpdateItem['kind'], string>> = { missed: 'The task was due while Margin was closed.', problem: 'The run stopped with an error. Open it to see why.', skipped: 'The task was due but did not start.' };


	const gate = createLoadGate(() => ({ count: items.length, failed: updatesStore.failed, loaded: updatesStore.loaded }));
	const view = $derived(gate.view);

	onMount(() => updatesStore.refresh());

	/** `local` changes the rows already on screen at once; the store is then asked only for the newest page and the count. */
	async function act(work: () => Promise<unknown>, local?: () => void) {
		busy = true;
		try {
			await work();
			local?.();
			await updatesStore.refresh();
			updatesStore.refreshDock();
		} catch (error) {
			note = describeError(error);
		} finally {
			busy = false;
		}
	}

	/**
	 * Menu actions change or remove the row that owns the open menu: running them at once leaves the menu half closed and the
	 * page locked (the menu keeps the body from taking clicks until it has finished closing). Let it close first.
	 */
	const afterMenu = (work: () => Promise<unknown>, local?: () => void) => setTimeout(() => void act(work, local), MENU_CLOSE_MS);

	/** Marks the row read, then opens its run as a chat; with no run to open, the job's page (and a short note there). */
	async function open(item: UpdateItem) {
		note = '';

		if (!item.read) void act(() => markUpdatesRead([item.id]), () => updatesStore.setRead([item.id], true));

		try {
			note = (await openUpdateTarget(item)) ?? '';
		} catch (error) {
			note = describeError(error);
		}
	}
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="updates-page">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<h1 class="font-serif text-display font-normal tracking-tight">Updates</h1>

		{#if items.length}
			<div class="flex gap-2">
				<Button disabled={busy || unread === 0} onclick={() => act(() => markUpdatesRead('all'), () => updatesStore.setRead('all', true))} size="sm" variant="outline">Mark all read</Button>

				<Button disabled={busy} onclick={() => act(() => clearUpdates('all'), () => updatesStore.drop('all'))} size="sm" variant="outline">Clear all</Button>
			</div>
		{/if}
	</div>

	{#if note}<p class="text-body-sm text-muted-foreground" data-testid="updates-note">{note}</p>{/if}

	{#if view === 'loading'}
		<div aria-busy="true" data-testid="updates-loading">
			<ul class="flex flex-col">
				{#each Array.from({ length: 4 }, (_, n) => n) as n (n)}
					<li class="flex items-start gap-3 border-b border-border py-3">
						<SkeletonBlock class="mt-2 size-2 shrink-0 rounded-full" />

						<div class="flex min-w-0 flex-1 flex-col gap-2">
							<SkeletonBlock class="h-5 w-2/3" />

							<SkeletonBlock class="h-4 w-1/3" />

							<SkeletonBlock class="h-10 w-full" />
						</div>

						<SkeletonBlock class="size-11 shrink-0" />
					</li>
				{/each}
			</ul>
		</div>
	{:else if view === 'error'}
		<LoadError onretry={() => gate.retry(() => updatesStore.refresh(true))} testid="updates" what="the updates" />
	{:else if view === 'empty'}
		<p class="text-body-sm text-muted-foreground" data-testid="updates-empty">Nothing new. Updates from your scheduled tasks show up here.</p>
	{:else}
		<ul class="flex flex-col">
			{#each items as item (item.id)}
				<li class="flex items-start gap-1 border-b border-border" data-read={item.read} data-testid="update-row">
					<button class="flex min-w-0 flex-1 items-start gap-3 text-left {LIST_ROW_GUTTER_CLASS} {LIST_ROW_CLASS}" data-testid="update-open" onclick={() => open(item)} type="button">
						<span aria-label={item.read ? 'Read' : 'Unread'} class="mt-2 size-2 shrink-0 rounded-full {item.read ? 'bg-transparent' : 'bg-primary'}" data-testid="update-dot"></span>

						<span class="min-w-0 flex-1">
							<span class="flex flex-wrap items-center gap-x-2 gap-y-1">
								<span class="text-body {item.read ? '' : 'font-medium'} break-words">{item.title}</span>

								{#if isFailure(item)}
									<Hint class="rounded-full bg-destructive/10 px-2 py-0.5 text-caption text-destructive" testid="update-failed" text={FAILURE_HINT[item.kind] ?? 'This run did not finish.'}>{FAILURE_LABEL[item.kind]}</Hint>
								{/if}

								{#if item.urgent}
									<Hint class="rounded-full bg-primary/10 px-2 py-0.5 text-caption text-primary" testid="update-urgent" text="The task marked this as worth looking at soon.">Urgent</Hint>
								{/if}
							</span>

							<span class="mt-0.5 block text-caption text-muted-foreground">{item.jobName} · <Hint text={new Date(item.time * 1000).toLocaleString()}>{when(item.time)}</Hint></span>

							{#if item.body}
								<span class="mt-1 line-clamp-2 text-body-sm text-muted-foreground">{item.body}</span>
							{/if}
						</span>

						<CaretRightIcon aria-hidden="true" class="{ROW_AFFORDANCE_CLASS} self-center" size={14} />
					</button>

					<DropdownMenu.Root>
						<DropdownMenu.Trigger aria-label="Actions for {item.title}" class="mt-1 flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="update-menu">
							<DotsThreeIcon size={20} weight="bold" />
						</DropdownMenu.Trigger>

						<DropdownMenu.Content align="end" class="min-w-40">
							{#if !item.read}
								<DropdownMenu.Item disabled={busy} onclick={() => afterMenu(() => markUpdatesRead([item.id]), () => updatesStore.setRead([item.id], true))}>Mark read</DropdownMenu.Item>
							{/if}

							<DropdownMenu.Item disabled={busy} onclick={() => afterMenu(() => clearUpdates([item.id]), () => updatesStore.drop([item.id]))}>Dismiss</DropdownMenu.Item>
						</DropdownMenu.Content>
					</DropdownMenu.Root>
				</li>
			{/each}
		</ul>

		<InfiniteSentinel list={updatesStore.list} rowClass="h-20" testid="updates" />
	{/if}
</div>
