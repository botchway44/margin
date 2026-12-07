<script lang="ts">
	/** The Updates page: what scheduled tasks found or finished, newest first. A click opens the chat of the run that made it. */
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import { ROUTES } from '#lib/constants/index.ts';
	import { getJob, allJobRuns, openRunChat } from '#lib/services/schedule.service.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { clearUpdates, markUpdatesRead, type UpdateItem } from '#lib/services/updates.service.ts';
	import { updatesStore } from '#lib/stores/updates.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { when } from '#lib/utils/schedule-tool.ts';
	import { loadState } from '#lib/utils/load-state.ts';
	import { isFailure, resolveUpdateTarget, sortUpdates, unreadCount } from '#lib/utils/updates-list.ts';
	import DotsThreeIcon from 'phosphor-svelte/lib/DotsThreeIcon';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';

	let busy = $state(false);
	let note = $state('');

	const MENU_CLOSE_MS = 250;

	const items = $derived(sortUpdates(updatesStore.items));
	const unread = $derived(unreadCount(updatesStore.items));

	const FAILURE_LABEL: Partial<Record<UpdateItem['kind'], string>> = { missed: 'Missed', problem: 'Failed', skipped: 'Not run' };

	const view = $derived(loadState({ count: items.length, failed: updatesStore.failed, loaded: updatesStore.loaded }));

	onMount(() => updatesStore.refresh());

	async function act(work: () => Promise<unknown>) {
		busy = true;
		try {
			await work();
			await updatesStore.refresh();
			updatesStore.refreshDock();
		} catch (error) {
			note = error instanceof Error ? error.message : String(error);
		} finally {
			busy = false;
		}
	}

	/**
	 * Menu actions change or remove the row that owns the open menu: running them at once leaves the menu half closed and the
	 * page locked (the menu keeps the body from taking clicks until it has finished closing). Let it close first.
	 */
	const afterMenu = (work: () => Promise<unknown>) => setTimeout(() => void act(work), MENU_CLOSE_MS);

	/** Marks the row read, then opens its run as a chat; with no run to open, the job's page (and a short note there). */
	async function open(item: UpdateItem) {
		note = '';

		if (!item.read) void act(() => markUpdatesRead([item.id]));

		try {
			const job = await getJob(item.job);
			const target = resolveUpdateTarget(item, job ? await allJobRuns(item.job) : null);

			if (target.kind === 'run') {
				await goto(RouterService.chat(await openRunChat(target.job, target.run)));
			} else if (target.kind === 'job') {
				await goto(`${resolve(ROUTES.SCHEDULED)}/${target.job}?from=updates`);
			} else {
				note = 'The task that made this update is gone, so there is nothing to open.';
			}
		} catch (error) {
			note = error instanceof Error ? error.message : String(error);
		}
	}
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="updates-page">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<h1 class="font-serif text-display font-normal tracking-tight">Updates</h1>

		{#if items.length}
			<div class="flex gap-2">
				<Button disabled={busy || unread === 0} onclick={() => act(() => markUpdatesRead('all'))} size="sm" variant="outline">Mark all read</Button>

				<Button disabled={busy} onclick={() => act(() => clearUpdates('all'))} size="sm" variant="outline">Clear all</Button>
			</div>
		{/if}
	</div>

	{#if note}<p class="text-body-sm text-muted-foreground" data-testid="updates-note">{note}</p>{/if}

	{#if view === 'loading'}
		<ul class="flex flex-col" data-testid="updates-loading">
			{#each [0, 1, 2, 3] as n (n)}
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
	{:else if view === 'error'}
		<p class="text-body-sm text-muted-foreground" data-testid="updates-error">Can't reach the chat store. <button class="underline underline-offset-2" onclick={() => updatesStore.refresh()} type="button">Retry</button></p>
	{:else if view === 'empty'}
		<p class="text-body-sm text-muted-foreground" data-testid="updates-empty">Nothing new. Updates from your scheduled tasks show up here.</p>
	{:else}
		<ul class="flex flex-col">
			{#each items as item (item.id)}
				<li class="flex items-start gap-1 border-b border-border" data-read={item.read} data-testid="update-row">
					<button class="flex min-h-11 min-w-0 flex-1 items-start gap-3 py-3 text-left" data-testid="update-open" onclick={() => open(item)} type="button">
						<span aria-label={item.read ? 'Read' : 'Unread'} class="mt-2 size-2 shrink-0 rounded-full {item.read ? 'bg-transparent' : 'bg-primary'}" data-testid="update-dot"></span>

						<span class="min-w-0 flex-1">
							<span class="flex flex-wrap items-center gap-x-2 gap-y-1">
								<span class="text-body {item.read ? '' : 'font-medium'} break-words">{item.title}</span>

								{#if isFailure(item)}
									<span class="rounded-full bg-destructive/10 px-2 py-0.5 text-caption text-destructive" data-testid="update-failed">{FAILURE_LABEL[item.kind]}</span>
								{/if}

								{#if item.urgent}
									<span class="rounded-full bg-primary/10 px-2 py-0.5 text-caption text-primary" data-testid="update-urgent">Urgent</span>
								{/if}
							</span>

							<span class="mt-0.5 block text-caption text-muted-foreground">{item.jobName} · {when(item.time)}</span>

							{#if item.body}
								<span class="mt-1 line-clamp-2 text-body-sm text-muted-foreground">{item.body}</span>
							{/if}
						</span>
					</button>

					<DropdownMenu.Root>
						<DropdownMenu.Trigger aria-label="Actions for {item.title}" class="mt-1 flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="update-menu">
							<DotsThreeIcon size={20} weight="bold" />
						</DropdownMenu.Trigger>

						<DropdownMenu.Content align="end" class="min-w-40">
							{#if !item.read}
								<DropdownMenu.Item disabled={busy} onclick={() => afterMenu(() => markUpdatesRead([item.id]))}>Mark read</DropdownMenu.Item>
							{/if}

							<DropdownMenu.Item disabled={busy} onclick={() => afterMenu(() => clearUpdates([item.id]))}>Dismiss</DropdownMenu.Item>
						</DropdownMenu.Content>
					</DropdownMenu.Root>
				</li>
			{/each}
		</ul>
	{/if}
</div>
