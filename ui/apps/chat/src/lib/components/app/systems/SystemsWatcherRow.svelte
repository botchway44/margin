<script lang="ts">
	/**
	 * The background watcher's card on the Systems page: a status pill (Off / On / Restarted 2 min ago), Turn on / Turn off, and the
	 * list of recent restarts in a dialog. Turning it on asks first, in one line, because it adds a login item for this user.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { getWatcher, setWatcher, type WatcherInfo } from '#lib/services/watcher.service.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';
	import { ago, eventWords, watcherLine, watcherNote, watcherPill } from '#lib/utils/watcher-text.ts';
	import ArrowsClockwiseIcon from 'phosphor-svelte/lib/ArrowsClockwiseIcon';
	import { onDestroy, onMount, untrack } from 'svelte';

	let info = $state<WatcherInfo | null>(null);
	let loaded = $state(false);
	let now = $state(Date.now() / 1000);
	let working = $state(false);
	let note = $state('');
	/** why turning it on failed, shown inside the dialog (which then stays open) */
	let problem = $state('');
	let consentOpen = $state(false);
	let restartsOpen = $state(false);
	let timer: ReturnType<typeof setInterval> | undefined;

	async function refresh() {
		info = await getWatcher();
		now = Date.now() / 1000;
		loaded = true;
	}

	async function change(on: boolean) {
		working = true;
		problem = '';
		note = '';

		const result = await setWatcher(on);

		working = false;

		if (result.error && on) {
			problem = result.error;

			return;
		}

		consentOpen = false;
		note = result.error ?? (watcherNote(on, result.storeStops));
		await refresh();
	}

	onMount(() => {
		void refresh();
		timer = setInterval(refresh, 10_000);
	});
	onDestroy(() => clearInterval(timer));

	// the live browser page sits over the window: it steps aside while a dialog is open
	$effect(() => {
		if (!consentOpen && !restartsOpen) return;

		untrack(() => sidePanel.cover());

		return () => untrack(() => sidePanel.uncover());
	});

	const pill = $derived(watcherPill(info, now));
	/** first load only, held a moment so it is seen; the card has no error of its own (a missing answer leaves it out) */
	const gate = createLoadGate(() => ({ count: info ? 1 : 0, failed: false, loaded }));
</script>

{#if gate.view === 'loading'}
	<div data-testid="watcher-loading"><SkeletonBlock class="my-2 h-16 w-full rounded-xl" /></div>
{:else if info !== null}
	<HomeRow icon={ArrowsClockwiseIcon} status={pill} subtitle={watcherLine(info)} testid="watcher-row" title="Background watcher">
		{#snippet actions()}
			{#if info?.supported}
				{#if info.installed}
					<ActionButton data-testid="watcher-restarts" onclick={() => (restartsOpen = true)} variant="ghost" verb="Recent restarts" />

					<ActionButton busy={working} busyLabel="Turning off..." class="min-w-28" data-testid="watcher-off" disabled={working} onclick={() => change(false)} variant="secondary" verb="Turn off" />
				{:else}
					<ActionButton data-testid="watcher-on" disabled={working} onclick={() => ((problem = ''), (consentOpen = true))} variant="secondary" verb="Turn on" />
				{/if}
			{/if}
		{/snippet}
	</HomeRow>

	{#if note}<p class="px-1 pt-2 text-caption text-muted-foreground" data-testid="watcher-note">{note}</p>{/if}
{/if}

<Dialog.Root bind:open={consentOpen}>
	<Dialog.Content class="gap-0 p-0 md:max-w-md" data-testid="watcher-consent">
		<Dialog.Header class="p-5 [&_[data-slot=dialog-description]]:pr-12">
			<Dialog.Title class="text-title" data-testid="watcher-consent-title">Turn on the background watcher?</Dialog.Title>

			<Dialog.Description class="text-body-sm text-muted-foreground" data-testid="watcher-consent-text">This adds a login item so Margin's store starts when you log in and again if it stops. You can remove it here any time.</Dialog.Description>
		</Dialog.Header>

		{#if problem}<p class="px-5 pb-3 text-body-sm text-destructive" data-testid="watcher-consent-problem" role="alert">{problem}</p>{/if}

		<div class="flex flex-wrap justify-end gap-2 px-5 pb-5">
			<Button class="max-lg:min-h-11" disabled={working} onclick={() => (consentOpen = false)} variant="ghost">Not now</Button>

			<Button class="min-w-32 max-lg:min-h-11" data-testid="watcher-consent-yes" disabled={working} onclick={() => change(true)}>{working ? 'Turning on...' : 'Turn on'}</Button>
		</div>
	</Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={restartsOpen}>
	<Dialog.Content class="gap-0 p-0" data-testid="watcher-restarts-dialog">
		<Dialog.Header class="border-b border-border/40 p-5">
			<Dialog.Title class="text-title">Recent restarts</Dialog.Title>

			<Dialog.Description class="text-body-sm text-muted-foreground">Every time the store started, newest first.</Dialog.Description>
		</Dialog.Header>

		<ul class="max-h-[60vh] overflow-y-auto p-2">
			{#each info?.events ?? [] as event (event.t + ':' + event.pid)}
				<li class="flex items-baseline justify-between gap-3 rounded-md px-3 py-2 text-body-sm" data-testid="watcher-event">
					<span class="min-w-0">{eventWords(event)}</span>

					<span class="shrink-0 text-caption text-muted-foreground">{ago(event.t, now)}</span>
				</li>
			{:else}
				<li class="px-3 py-6 text-center text-body-sm text-muted-foreground">No starts recorded yet.</li>
			{/each}
		</ul>

		{#if info?.logs}<p class="border-t border-border/40 p-4 text-caption text-muted-foreground">Logs are in {info.logs}</p>{/if}
	</Dialog.Content>
</Dialog.Root>
