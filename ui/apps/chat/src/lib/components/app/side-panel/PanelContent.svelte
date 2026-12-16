<script lang="ts">
	/**
	 * What the active tab shows (docs/plans/panel-tabs.md): a view (Files, Tasks, Context, Logs, Runs), the board, a file, an attachment or a browser page; with no tab open, the empty state.
	 * Only a browser tab shows the live page (a native view): leaving it for anything else unmounts LiveBrowser, which gives the page back to its window.
	 */
	import AttachmentDocViewer from './AttachmentDocViewer.svelte';
	import BrowserPeek from './BrowserPeek.svelte';
	import FilesList from './FilesList.svelte';
	import FileViewer from './FileViewer.svelte';
	import LiveBrowser from './LiveBrowser.svelte';
	import LogsView from './LogsView.svelte';
	import PanelEmpty from './PanelEmpty.svelte';
	import TasksList from './TasksList.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import Board from '#lib/components/app/board/Board.svelte';
	import ContextView from '#lib/components/app/context/ContextView.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import RunsTab from '#lib/components/app/scheduled/RunsTab.svelte';
	import { locateFile } from '#lib/services/chat-dir.service.ts';
	import { type ChatFile } from '#lib/services/chat-files.service.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import type { PanelHome } from '#lib/utils/panel-home.svelte.ts';
	import { tick, untrack } from 'svelte';

	let { home }: { home: PanelHome } = $props();

	/** the live page needs the desktop app; the hidden browser (the one scheduled jobs use) is shown as pictures */
	const hasLive = typeof window !== 'undefined' && Boolean(window.desktop?.browser);
	const now = $derived(sidePanel.active);
	// a file tab holds `@chat/<chat>/<path>` (this chat's or its project's file) or a plain path (the whole sandbox)
	const known = $derived(now?.kind === 'file' ? [...(home.mine?.files ?? []), ...(home.mine?.project?.files ?? []), ...(home.snap?.artifacts ?? [])] : []);
	const ofChat = $derived(now?.kind === 'file' && now.path.startsWith('@chat/'));
	// a file opened from a folder of the Folders view can be one the Recent list does not hold: it is looked up in its own folder (and again when the lists are read, so a deleted file is noticed)
	let located = $state<{ path: string; row: ChatFile | null } | null>(null);
	const inKnown = $derived(now?.kind === 'file' ? known.find((f) => f.path === now.path) : undefined);
	const opened = $derived(inKnown ?? (now?.kind === 'file' && located?.path === now.path ? (located.row ?? undefined) : undefined));
	const searched = $derived(!ofChat || inKnown !== undefined || (now?.kind === 'file' && located?.path === now.path));
	const lists = $derived(ofChat ? home.mine !== null : Boolean(home.snap?.artifacts));

	$effect(() => {
		const path = now?.kind === 'file' ? now.path : null;

		// only a chat's file that the lists do not hold; read again whenever the lists are (the 15 s poll), so a deleted file is noticed
		if (path === null || !path.startsWith('@chat/') || home.mine === null || inKnown !== undefined) return;

		void locateFile(path).then((row) => {
			if (row !== undefined && untrack(() => sidePanel.active?.kind === 'file' && sidePanel.active.path === path)) located = { path, row };
		});
	});

	/** Back from an attachment: the Files list returns and takes the focus, so a keyboard user is not left on nothing */
	async function backToFiles(): Promise<void> {
		if (now) sidePanel.closeTab(now.id);

		sidePanel.backToFiles();
		await tick();
		document.querySelector<HTMLElement>('[data-testid=side-files]')?.focus();
	}
</script>

{#if now === null}
	<PanelEmpty />
{:else if now.kind === 'view'}
	{#if now.view === 'files'}
		<FilesList {home} />
	{:else if now.view === 'tasks'}
		<TasksList {home} />
	{:else if now.view === 'context'}
		<div class="h-full overflow-auto" data-testid="side-context"><ContextView /></div>
	{:else if now.view === 'logs'}
		<LogsView />
	{:else if sidePanel.runRef}
		<RunsTab runRef={sidePanel.runRef} />
	{/if}
{:else if now.kind === 'file'}
	{#if opened}
		{#key opened.path}
			<FileViewer file={opened} onback={() => sidePanel.backToFiles()} />
		{/key}
	{:else if lists && searched}
		<div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center" data-testid="side-file-missing">
			<p class="text-body-sm text-muted-foreground">That file is not in the folder any more.</p>

			<Button class="max-lg:min-h-11" onclick={() => sidePanel.closeTab(now.id)} variant="outline">Close this tab</Button>
		</div>
	{:else if ofChat && home.mineFailed}
		<LoadError back={false} onretry={() => home.loadMine()} testid="side-file" what="the file" />
	{:else}
		<div class="p-2"><SkeletonRows count={3} rowClass="h-[3.25rem] rounded-lg" /></div>
	{/if}
{:else if now.kind === 'board'}
	<!-- one board per chat: another chat is another board, so it is made again (and the old one saved) when the chat changes -->
	{#if sidePanel.boardChat}
		{#key sidePanel.boardChat}<Board chat={sidePanel.boardChat} />{/key}
	{/if}
{:else if now.kind === 'doc'}
	{#if sidePanel.doc}<AttachmentDocViewer doc={sidePanel.doc} onback={backToFiles} />{/if}
{:else if now.kind === 'browser'}
	{#if hasLive && !sidePanel.hiddenBrowser}
		<LiveBrowser />
	{:else}
		<div class="flex h-full min-h-0 flex-col">
			{#if hasLive}
				<div class="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5 text-caption text-muted-foreground">
					The hidden browser is the one scheduled jobs use.
					<Button class="ml-auto max-lg:min-h-11" data-testid="browser-mode" onclick={() => (sidePanel.hiddenBrowser = false)} size="sm" variant="ghost">Back to the live browser</Button>
				</div>
			{/if}

			<div class="min-h-0 flex-1"><BrowserPeek /></div>
		</div>
	{/if}
{/if}
