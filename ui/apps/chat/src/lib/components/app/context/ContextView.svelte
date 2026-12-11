<script lang="ts">
	/**
	 * What is in the next prompt, part by part. ONE component for the side panel's Context tab and the phone's gauge drawer.
	 * Counted when it opens and after each reply, never while a reply streams (stores/context-panel.svelte.ts).
	 */
	import AutoCompactPicker from './AutoCompactPicker.svelte';
	import ContextBar from './ContextBar.svelte';
	import ContextDropScreen from './ContextDropScreen.svelte';
	import ContextLine from './ContextLine.svelte';
	import ContextMemoryScreen from './ContextMemoryScreen.svelte';
	import ContextPins from './ContextPins.svelte';
	import ContextRow from './ContextRow.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { FoldVertical, Loader2 } from '@lucide/svelte';
	import ContextGaugeDetails from '#lib/components/app/chat/ChatForm/ChatFormContextGauge/ContextGaugeDetails.svelte';
	import ContextGaugeLoadModel from '#lib/components/app/chat/ChatForm/ChatFormContextGauge/ContextGaugeLoadModel.svelte';
	import { gaugePopupClose } from '#lib/components/app/chat/ChatForm/ChatFormContextGauge/gauge-popup.svelte.ts';
	import KeyboardShortcutInfo from '#lib/components/app/misc/KeyboardShortcutInfo.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import StatusDot from '#lib/components/app/misc/StatusDot.svelte';
	import { shortcutKeys } from '#lib/constants/shortcut-registry.ts';
	import { useContextGauge } from '#lib/hooks/use-context-gauge.svelte.ts';
	import { contextPanel } from '#lib/stores/context-panel.svelte.ts';
	import { agenticStore, chatStore, conversationsStore } from '#lib/stores/index.ts';
	import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
	import { autoCompactFraction } from '#lib/utils/compaction-setting.ts';
	import { contextStatus, formatTokens } from '#lib/utils/context-breakdown.ts';
	import type { MemoryScopeKey } from '#lib/utils/context-memory.ts';
	import { type ContextPinsState, createContextPins } from '#lib/utils/context-pins.ts';
	import { memoryLinks } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { page } from '$app/state';
	import { untrack } from 'svelte';

	interface Props {
		/** The drawer brings its own title. */
		inDrawer?: boolean;
	}

	let { inDrawer = false }: Props = $props();

	const gauge = useContextGauge();
	// the chat comes from the ROUTE: the store's active conversation stays set after leaving a chat (AGENTS.md), so Home would show it
	const convId = $derived(page.params.id ?? null);
	const activeId = $derived(conversationsStore.activeConversation?.id ?? null);
	const breakdown = $derived(contextPanel.breakdown);
	const autoAt = $derived(autoCompactFraction(settingsStore.config));
	const status = $derived(contextStatus(breakdown?.percentUsed ?? null, autoAt));
	const env = $derived(contextPanel.environment);
	const rough = $derived(breakdown !== null && !breakdown.allExact);
	// the point is shown from the picker (the setting), so it moves the moment it is changed, before the next count
	const autoAtTokens = $derived(breakdown?.total != null && autoAt !== null ? Math.round(breakdown.total * autoAt) : null);

	// the chat's pins (C-205): the Pins row folds open in place. One controller per chat; it reads when the tab opens or the chat changes, and its count
	// (the store's own, the same the pins block says) moves live with every edit, removal and undo
	let pinsCtl = $state<ReturnType<typeof createContextPins> | null>(null);
	let pinsView = $state<ContextPinsState | null>(null);

	$effect(() => {
		const id = convId;

		pinsCtl = null;
		pinsView = null;

		if (!id) return;

		const ctl = createContextPins(id);
		const off = ctl.subscribe((next) => (pinsView = next));

		pinsCtl = ctl;
		void ctl.load();

		return off;
	});

	// The gauge hook's processing state follows a live reply only while it is monitoring.
	$effect(() => {
		gauge.startMonitoring();
	});

	// Count when the tab opens and after each reply. While a reply streams nothing is counted: the busy flag is read first, so the
	// per-chunk churn of the messages is not even tracked then.
	$effect(() => {
		void convId;
		void activeId;

		// another chat (or Home) clears the rows at once, even while a reply streams: the store decides (utils/context-refresh.ts)
		if (chatStore.isLoading || chatStore.isStreaming()) {
			untrack(() => void contextPanel.refresh(convId));

			return;
		}

		void conversationsStore.branchForCounts.length; // the older part of a long chat arrives after the window
		void conversationsStore.activeMessages.length;
		void conversationsStore.activeMessages.at(-1)?.content.length;
		void gauge.contextUsed;
		void gauge.contextTotal;
		void gauge.isActiveModelLoaded;

		untrack(() => void contextPanel.refresh(convId));
	});

	const showCompactButton = $derived(chatStore.canCompact(conversationsStore.branchForCounts));
	const isCompacting = $derived(convId !== null && chatStore.isCompacting(convId));
	const isCompactDisabled = $derived(convId === null || chatStore.isChatLoading(convId) || agenticStore.isRunning(convId));
	// the screen one tap away inside the tab: none (the list), Memory (and one scope of it), or what the next compaction folds
	type Screen = { kind: 'list' } | { kind: 'memory'; scope: MemoryScopeKey | null } | { kind: 'drop' };
	let screen = $state<Screen>({ kind: 'list' });

	// another chat starts at the list
	$effect(() => {
		void convId;
		screen = { kind: 'list' };
	});

	// a page of its own (Memory): the drawer closes first, so the page is not left under it
	function navigate(href: string) {
		if (inDrawer) gaugePopupClose();

		void goto(href);
	}
	const detail = (key: string) => (key === 'memory' ? (env.notes > 0 ? `${env.notes} note ${env.notes === 1 ? 'file' : 'files'}` : 'Notes about you and this chat') : undefined);
	// the Pins row is the prompt's own row (it has the tokens); it folds open in place. With no tokens counted yet the plain line stands in
	const pinnedRow = $derived(breakdown?.rows.find((row) => row.key === 'pinned') ?? null);
	const openPins = () => navigate(memoryLinks.chat(convId ?? ''));
	function handleCompact() {
		// the drawer closes as it did, so the chat shows the compaction
		if (inDrawer) gaugePopupClose();

		void chatStore.compactConversation();
	}
	const folderLine = $derived(env.folder ? env.folder.replace(/^\/Users\/[^/]+/, '~') : '');
</script>

<div class={['flex flex-col gap-4', inDrawer ? 'px-4 pb-4' : 'p-3']} data-testid="context-view">
	{#if !convId}
		<p class="text-body-sm text-muted-foreground" data-testid="context-no-chat">Open a chat to see what is in its prompt.</p>
	{:else if screen.kind === 'memory'}
		<ContextMemoryScreen {convId} onback={() => (screen = screen.kind === 'memory' && screen.scope ? { kind: 'memory', scope: null } : { kind: 'list' })} onnavigate={navigate} onscope={(scope) => (screen = { kind: 'memory', scope })} rows={contextPanel.memory} scope={screen.scope} />
	{:else if screen.kind === 'drop' && contextPanel.nextDrop}
		<ContextDropScreen drop={contextPanel.nextDrop} onback={() => (screen = { kind: 'list' })} />
	{:else}
		<div class="flex items-center gap-2">
			{#if !inDrawer}<h2 class="text-body font-medium">Context</h2>{/if}

			<span class="flex-1"></span>

			{#if showCompactButton}
				<Button class="gap-1.5" data-testid="context-compact" disabled={isCompactDisabled} onclick={handleCompact} size="sm" variant="secondary">
					{#if isCompacting}
						<Loader2 class="size-icon-md animate-spin" />Compacting...
					{:else}
						<FoldVertical class="size-icon-md" />Compact now

						<KeyboardShortcutInfo class="max-md:hidden [@media(hover:none)]:hidden" keys={shortcutKeys('compact-chat')} visible />
					{/if}
				</Button>
			{/if}
		</div>

		{#if gauge.activeModelId !== null && !gauge.isActiveModelLoaded}
			<ContextGaugeLoadModel isLoading={gauge.isActiveModelLoading} modelId={gauge.activeModelId} onLoad={gauge.loadModel} />
		{/if}

		<Loadable back={false} onretry={() => contextPanel.refresh(convId)} state={{ count: breakdown ? breakdown.rows.length : 0, failed: false, loaded: breakdown !== null }} testid="context" what="the context">
			{#snippet skeleton()}<SkeletonRows count={6} rowClass="h-11 rounded-lg" />{/snippet}

			{#if breakdown}
				<div class="flex flex-col gap-2">
					{#if breakdown.total !== null}
						<ContextBar {autoAt} rows={breakdown.rows} total={breakdown.total} />

						<div class="flex items-baseline justify-between gap-2 text-body-sm" data-testid="context-headline">
							<span><span class="font-medium" data-testid="context-percent">{Math.round(breakdown.percentUsed ?? 0)}%</span> used</span>

							<span class="tabular-nums text-muted-foreground" data-testid="context-used">{#if rough}about {/if}{formatTokens(breakdown.used)} of {formatTokens(breakdown.total)}</span>
						</div>

						<p class="flex items-center gap-1.5 text-body-sm text-muted-foreground" data-level={status.level} data-testid="context-status"><StatusDot state={status.dot} />{status.text}</p>
					{:else}
						<p class="text-body-sm tabular-nums text-muted-foreground" data-testid="context-headline">{#if rough}About {/if}{formatTokens(breakdown.used)} in the next prompt. The window size is not known yet.</p>
					{/if}

					{#if contextPanel.roughReason}
						<p class="text-caption text-muted-foreground" data-testid="context-rough">Rough counts: {contextPanel.roughReason}.</p>
					{/if}
				</div>

				<div class="flex flex-col gap-1.5">
					<AutoCompactPicker />

					{#if autoAtTokens !== null}
						<p class="text-caption text-muted-foreground" data-testid="context-auto-at">Compacts when the prompt reaches about {formatTokens(autoAtTokens)}.</p>
					{:else if autoAt === null}
						<p class="text-caption text-muted-foreground" data-testid="context-auto-off">Off: the chat can grow past the window, and then the model cannot answer it.</p>
					{/if}
				</div>

				{#if env.folder}
					<section class="flex flex-col" data-testid="context-environment">
						<h3 class="px-1 pb-1 text-caption font-medium tracking-wide text-muted-foreground uppercase">Environment</h3>

						<div class="flex min-h-11 flex-col justify-center px-1 py-1" data-testid="context-folder">
							<span class="flex gap-1 text-body-sm">Folder{#if env.branch}<span class="text-muted-foreground">on</span><span class="truncate" data-testid="context-branch">{env.branch}</span>{/if}</span>

							<span class="truncate text-caption text-muted-foreground">{folderLine}</span>
						</div>

						{#if env.instructions.length > 0}
							<div class="flex min-h-11 flex-col justify-center px-1 py-1" data-testid="context-instructions">
								<span class="text-body-sm">Instructions</span>

								<span class="truncate text-caption text-muted-foreground">{env.instructions.join(', ')}</span>
							</div>
						{/if}
					</section>
				{/if}

				<section class="flex flex-col" data-testid="context-rows">
					<h3 class="px-1 pb-1 text-caption font-medium tracking-wide text-muted-foreground uppercase">In the prompt</h3>

					{#each breakdown.rows as row (row.key)}
						{#if row.key === 'pinned' && pinsCtl && pinsView?.loaded}
							<ContextPins controller={pinsCtl} onopenall={openPins} row={pinnedRow} state={pinsView} />
						{:else if row.key !== 'pinned'}
						<ContextRow detail={detail(row.key)} onopen={row.key === 'memory' ? () => (screen = { kind: 'memory', scope: null }) : undefined} {row} />
						{/if}
					{/each}
				</section>

				{#if pinsCtl && pinsView?.loaded && !pinnedRow}
					<ContextPins controller={pinsCtl} onopenall={openPins} row={pinnedRow} state={pinsView} />
				{/if}

				{#if contextPanel.nextDrop}
					<ContextLine exact={contextPanel.nextDrop.exact} label="Next to drop" line="{contextPanel.nextDrop.count} older {contextPanel.nextDrop.count === 1 ? 'message' : 'messages'} fold at the next compaction" onopen={() => (screen = { kind: 'drop' })} testid="context-next-drop" tokens={contextPanel.nextDrop.tokens} />
				{/if}

				{#if contextPanel.lastCompaction}
					<p class="text-caption text-muted-foreground" data-testid="context-last-compacted">{contextPanel.lastCompaction.text}</p>
				{/if}

				{#if gauge.hasAnyUsage}
					<ContextGaugeDetails
						averageTokensPerSecond={gauge.averageTokensPerSecond}
						cumulativeCacheTotal={gauge.cumulativeCacheTotal}
						cumulativeOutput={gauge.cumulativeOutput}
						cumulativeRead={gauge.cumulativeRead}
						currentCache={gauge.currentCache}
						currentFresh={gauge.currentFresh}
						currentOutput={gauge.currentOutput}
						currentRead={gauge.currentRead}
						kvTotal={gauge.kvTotal}
						transientDetails={gauge.transientDetails}
					/>
				{/if}
			{/if}
		</Loadable>
	{/if}
</div>
