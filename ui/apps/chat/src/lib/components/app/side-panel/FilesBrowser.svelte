<script lang="ts">
	/**
	 * The Folders view of the Files tab (docs/plans/files-browser.md): the chat's own folder one level at a time, like Finder. Folders first, then files; a folder is entered, not expanded in place,
	 * and the path bar goes back up. Package-install noise is hidden until "Show hidden". It reads the chat the panel belongs to, once per read (utils/files-browser.svelte.ts).
	 * C-497: when the chat has folders besides its own (attached ones, or a working folder outside it) it opens on "This chat", the list of them (FilesHome.svelte); each row is entered one
	 * level at a time, the path bar starts at "This chat", and the files inside open in the same viewers as the chat's own. Keyboard: Up/Down/Home/End move, Enter opens, Backspace or Cmd+Up goes to the folder above; the list is a `list`, not a tree (nothing expands).
	 */
	import FilesDirRow from './FilesDirRow.svelte';
	import FilesHome from './FilesHome.svelte';
	import FilesPathBar from './FilesPathBar.svelte';
	import FilesRow from './FilesRow.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { fileOf } from '#lib/services/chat-dir.service.ts';
	import { revealable } from '#lib/services/reveal.service.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { barPieces, EARLIER, emptyOwnWords, HOME, HOME_CRUMB, isRoot, OWN_ROOT, revealLabel } from '#lib/utils/files-path.ts';
	import { RootActions } from '#lib/utils/files-root-actions.svelte.ts';
	import type { PanelHome } from '#lib/utils/panel-home.svelte.ts';
	import { onMount, tick, untrack } from 'svelte';

	const POLL_MS = 15_000;

	let { home }: { home: PanelHome } = $props();

	const browser = $derived(home.browser);
	let list = $state<HTMLElement | null>(null);
	let root = $state<HTMLElement | null>(null);
	let cursor = $state<string | null>(null);

	// the folder is kept for the chat on screen by the side panel (so it survives a restart)
	$effect(() => {
		browser.onmove = (chat, path) => {
			if (sidePanel.chatKey === chat) sidePanel.setFolder(isRoot(path) ? null : path);
		};
	});

	// the chat's remembered folder is taken back once the side panel is showing that same chat
	$effect(() => {
		if (!browser.restored && browser.chat !== null && sidePanel.chatKey === browser.chat) untrack(() => browser.restore(sidePanel.folder, true));
	});

	const actions = new RootActions(
		() => browser.chat,
		async () => void (await browser.load())
	);

	$effect(() => {
		actions.project = home.mine?.project != null;
	});

	// another chat on screen: a question or a note made for the chat before is gone
	$effect(() => {
		void browser.chat;
		untrack(() => actions.reset());
	});

	// inside a folder, the path bar needs to know whether "This chat" is a list of folders: read it once for each folder the person goes into
	$effect(() => {
		if (browser.restored && browser.chat !== null && browser.root !== HOME) void [browser.root, untrack(() => browser.learnRoots())];
	});

	const dir = $derived(browser.dir);
	const entries = $derived(dir?.entries ?? []);
	const onHome = $derived(browser.root === HOME);
	const own = $derived(browser.root === OWN_ROOT);
	/** the top of the chat's own folder (the only place "Earlier files" and the project line belong) */
	const atRoot = $derived(own && isRoot(browser.path));
	const earlier = $derived(dir !== null && atRoot && dir.older);
	const pieces = $derived(barPieces(browser.root, browser.path, browser.rootLabel, browser.hasHome));
	const homeRows = $derived(browser.roots?.roots ?? []);
	const dropPaths = $derived((browser.drops ?? []).map((f) => `@drop/${browser.chat}/${f.messageId}/${f.index}`));
	const project = $derived(home.mine?.project ?? null);
	const gate = $derived(onHome ? { count: homeRows.length + dropPaths.length, failed: browser.failed, loaded: browser.roots !== null } : { count: entries.length + (earlier ? 1 : 0), failed: browser.failed, loaded: dir !== null || browser.chat === null || browser.detached });
	const hiddenCount = $derived(browser.hiddenSeen?.path === browser.path ? browser.hiddenSeen.count : 0);
	// an attached folder is a plain explorer: everything in it is listed, so there is no Show hidden there (only the chat's own work folder keeps it)
	const showSwitch = $derived(own && (browser.hidden || hiddenCount > 0));
	const homeStop = $derived(cursor !== null && (homeRows.some((r) => r.key === cursor) || dropPaths.includes(cursor)) ? cursor : (homeRows.find((r) => r.key !== '' && r.status === 'ok')?.key ?? dropPaths[0] ?? null));
	const stop = $derived(onHome ? homeStop : cursor !== null && (entries.some((e) => e.rel === cursor) || (earlier && cursor === EARLIER)) ? cursor : (entries[0]?.rel ?? (earlier ? EARLIER : null)));
	/** the way out of a folder with more than it shows: Finder lists it all (only where Finder can be asked) */
	const showMore = $derived(browser.chat !== null && own && browser.path !== EARLIER && revealable(`@chat/${browser.chat}/${browser.path}`) ? ' Show the folder in Finder to see them all.' : '');
	const rest = $derived(dir === null ? 0 : dir.more);

	function rows(): HTMLElement[] {
		return list ? [...list.querySelectorAll<HTMLElement>('[data-testid=side-dir], [data-testid=side-file], [data-testid=files-root], [data-testid=files-drop]')] : [];
	}

	/** True while the focus is somewhere the browser may move it: on the page's body (the row that had it is gone) or inside the browser. Never when the person went on to the message box. */
	function mayMoveFocus(): boolean {
		const at = document.activeElement;

		return at === null || at === document.body || Boolean(root?.contains(at));
	}

	/** After the person went in or up the focus lands on the folder just left, or on the first row (never moved by a quiet read, and never taken from another part of the page). The rows may not be drawn yet (the skeleton holds them back a moment), so it waits for them. */
	function place(): void {
		const want = browser.refocus;

		if (want === null) return;

		if (!mayMoveFocus()) {
			browser.refocus = null;

			return;
		}

		const all = rows();

		if (all.length === 0) return;

		(all.find((r) => want.rel !== null && r.dataset.rel === want.rel) ?? all[0]).focus();
		browser.refocus = null;
	}

	$effect(() => {
		void [dir, browser.refocus];
		void tick().then(place);

		// while the next folder is being read the rows are gone: the focus waits on the browser itself, so Backspace or Cmd+Up pressed again still reaches it
		if (dir === null && browser.refocus !== null && document.activeElement === document.body) untrack(() => root?.focus({ preventScroll: true }));
	});

	// the folder is read again every 15 seconds, only while it is on screen (not on Recent, another tab or a closed panel); coming back to it reads it at once
	onMount(() => {
		if (untrack(() => browser.restored)) void browser.load(true);
	});

	$effect(() => {
		if (!browser.restored) return;

		const timer = setInterval(() => void browser.load(true), POLL_MS);

		return () => clearInterval(timer);
	});

	/** the list was drawn: the focus that was waiting for it can land */
	function drawn(node: HTMLElement): void {
		if (node.isConnected) void tick().then(place);
	}

	function onkey(event: KeyboardEvent): void {
		// only from a row or the browser itself (not from the Show hidden switch or the path bar's buttons)
		if (event.target !== root && !(event.target instanceof HTMLElement && event.target.dataset.rel !== undefined)) return;

		const all = rows();
		const at = all.findIndex((r) => r === document.activeElement);

		if (event.key === 'Backspace' || (event.key === 'ArrowUp' && event.metaKey)) {
			event.preventDefault();
			browser.up();

			return;
		}

		const next = event.key === 'ArrowDown' ? at + 1 : event.key === 'ArrowUp' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : null;

		if (next === null || all.length === 0) return;

		event.preventDefault();
		all[Math.min(all.length - 1, Math.max(0, next))]?.focus();
	}

	function empty(): string {
		// the new-chat page has no folder yet: nothing to read, and nothing made
		if (browser.chat === null) return emptyOwnWords(false);

		if (dir === null) return '';

		if (dir.hiddenCount > 0 && !browser.hidden) return 'Only hidden files here. Show hidden to see them.';

		return atRoot ? emptyOwnWords(browser.hasHome) : 'This folder is empty.';
	}
</script>

<div bind:this={root} class="outline-none" data-testid="files-browser" onkeydown={onkey} role="presentation" tabindex="-1">
	{#if onHome}
		<h2 class="px-2 pt-1 pb-0.5 text-body-sm font-medium" data-testid="files-home-title">This chat</h2>
	{:else}
		<FilesPathBar canUp={!atRoot || browser.hasHome} ongo={(p) => (p === HOME_CRUMB ? browser.goHome(browser.root) : browser.go(p))} onup={() => browser.up()} open={browser.chat !== null && own && browser.path !== EARLIER ? `@chat/${browser.chat}/${browser.path}` : ''} openLabel={atRoot ? "Show this chat's folder in Finder" : revealLabel(pieces.at(-1)?.label ?? '', 'folder')} {pieces} />
	{/if}

	{#if browser.gone}
		<p class="px-2 pb-1 text-caption text-muted-foreground" data-testid="files-gone" role="status">That folder is gone, so this is the one above it.</p>
	{/if}

	{#if showSwitch}
		<div class="flex min-h-11 items-center justify-end px-2 lg:min-h-8">
			<button aria-checked={browser.hidden} class="flex min-h-11 items-center gap-2 rounded-md px-1 text-caption text-muted-foreground hover:text-foreground lg:min-h-0" data-testid="files-hidden-switch" onclick={() => browser.toggleHidden()} role="switch" type="button">
				<span aria-hidden="true" class="relative inline-block h-4 w-7 shrink-0 rounded-full transition-colors {browser.hidden ? 'bg-foreground' : 'bg-muted-foreground/40'}">
					<span class="absolute top-0.5 left-0.5 size-3 rounded-full bg-background transition-transform {browser.hidden ? 'translate-x-3' : ''}"></span>
				</span>
				Show hidden{hiddenCount > 0 ? ` (${hiddenCount})` : ''}
			</button>
		</div>

		{#if browser.switchFailed}
			<p class="px-2 pb-1 text-right text-caption text-muted-foreground" data-testid="files-switch-failed" role="status">The folder could not be read just now, so Show hidden stays as it was.</p>
		{/if}
	{/if}

	<Loadable back={false} onretry={() => browser.load()} state={gate} testid="side-files" what="the folder">
		{#snippet skeleton()}<SkeletonRows count={5} rowClass="h-[3.25rem] rounded-lg" />{/snippet}

		<div bind:this={list} use:drawn onfocusin={(e) => (cursor = e.target instanceof HTMLElement ? (e.target.dataset.rel ?? null) : null)}>
			{#if onHome}
				{#if browser.roots !== null}<FilesHome {actions} chat={browser.chat ?? ''} drops={browser.drops ?? []} onopen={(key) => browser.enterRoot(key)} roots={browser.roots} tabindex={(key) => (stop === key ? 0 : -1)} />{/if}
			{:else if browser.detached}
				<div class="flex flex-col items-start gap-2 p-2" data-testid="files-detached">
					<p class="text-body-sm text-muted-foreground">This folder is not attached any more.</p>

					<Button class="max-lg:min-h-11" data-testid="files-detached-back" onclick={() => browser.goHome(browser.root)} size="sm" variant="outline">Back to this chat's folders</Button>
				</div>
			{:else}
				{#if (dir !== null || browser.chat === null) && entries.length === 0 && !earlier}
					<p class="p-2 text-body-sm text-muted-foreground" data-testid="side-files-empty">{empty()}</p>
				{/if}

				<div aria-label="Files and folders" data-testid="files-list" role="list">
					{#each entries as e (e.rel)}
						<div role="listitem">
							{#if e.kind === 'dir'}
								<FilesDirRow modified={e.modified} name={e.name} onopen={() => browser.go(e.rel)} open={e.open} rel={e.rel} tabindex={stop === e.rel ? 0 : -1} />
							{:else}
								<FilesRow file={fileOf(e)} showPath={false} tabindex={stop === e.rel ? 0 : -1} />
							{/if}
						</div>
					{/each}

					{#if earlier}
						<div role="listitem"><FilesDirRow earlier name="Earlier files" note="Kept from before this chat had a work folder" onopen={() => browser.go(EARLIER)} rel={EARLIER} tabindex={stop === EARLIER ? 0 : -1} /></div>
					{/if}
				</div>
			{/if}
		</div>

		{#if rest > 0 || dir?.moreAtLeast}
			<p class="px-2 pt-1 text-caption text-muted-foreground" data-testid="files-more">{dir?.moreAtLeast ? (rest > 0 ? `And at least ${rest} more are not shown.` : 'And more are not shown.') : `And ${rest} more are not shown.`}{showMore}</p>
		{/if}

		{#if project && atRoot && dir !== null}
			<p class="px-2 pt-3 text-caption text-muted-foreground" data-testid="files-project-line">Files from {project.name}'s other chats are under Recent.</p>
		{/if}
	</Loadable>
</div>
