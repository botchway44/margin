<script lang="ts">
	/**
	 * The Files view of the chat on screen, in two views of one tab: Folders (the default: "This chat", the list of every folder the chat works in, each entered one level at a time, like Finder; a chat with
	 * no folder besides its own opens on its own) and Recent ("Made in this chat": what this chat made or
	 * downloaded, newest first, and, when the chat is in a project, what the project's other chats made). Package-install noise is left out of both.
	 * "All files" shows the whole sandbox folder instead (off for every chat that comes on screen). Picking a file opens it as a tab of its own (docs/plans/panel-tabs.md).
	 */
	import FilesBrowser from './FilesBrowser.svelte';
	import FilesRow from './FilesRow.svelte';
	import RevealNotice from './RevealNotice.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import type { FilesView } from '#lib/utils/files-browser.svelte.ts';
	import { emptyOwnWords } from '#lib/utils/files-path.ts';
	import type { PanelHome } from '#lib/utils/panel-home.svelte.ts';
	import { revealNotice } from '#lib/utils/reveal-notice.svelte.ts';
	import { untrack } from 'svelte';

	let { home }: { home: PanelHome } = $props();

	const VIEWS: { id: FilesView; label: string }[] = [
		{ id: 'folders', label: 'Folders' },
		{ id: 'recent', label: 'Recent' }
	];

	const sandbox = $derived(home.snap?.artifacts ?? []);
	const mine = $derived(home.mine?.files ?? []);
	const project = $derived(home.mine?.project ?? null);
	const all = $derived(home.showAll);
	const view = $derived(home.browser.view);
	const state = $derived(
		all
			? { count: sandbox.length, failed: home.snap !== null && home.snap.artifacts === null, loaded: home.snap !== null }
			: { count: mine.length + (project?.files.length ?? 0), failed: home.mineFailed, loaded: home.mine !== null }
	);

	// Show in Finder failed (the file is probably gone): the lists read again, so a row that is not there any more goes
	$effect(() => {
		if (revealNotice.failures === 0) return;

		untrack(() => {
			void home.load();
			void home.browser.load(true);
		});
	});
</script>

<div class="h-full overflow-auto p-2 outline-none" data-testid="side-files" tabindex="-1">
	{#if !all}
		<div aria-label="Files view" class="mb-1 flex gap-1 rounded-lg bg-muted p-0.5" data-testid="files-views" role="group">
			{#each VIEWS as v (v.id)}
				<button aria-pressed={view === v.id} class="min-h-11 flex-1 rounded-md px-2 text-caption font-medium transition-colors focus-visible:outline-none lg:min-h-7 {view === v.id ? 'bg-background text-foreground ring-1 ring-border' : 'text-muted-foreground hover:text-foreground'}" data-testid="files-view-{v.id}" onclick={() => home.browser.setView(v.id)} type="button">{v.label}</button>
			{/each}
		</div>
	{/if}

	<RevealNotice />

	{#if !all && view === 'folders'}
		<FilesBrowser {home} />
	{:else}
		<Loadable back={false} onretry={() => home.load()} {state} testid="side-files" what="the files">
			{#snippet skeleton()}<SkeletonRows count={5} rowClass="h-[3.25rem] rounded-lg" />{/snippet}

			{#if all}
				<p class="px-2 pt-1 pb-1 text-caption text-muted-foreground" data-testid="side-files-heading">Every file in the sandbox folder, not only this chat's.</p>

				{#if sandbox.length === 0}<p class="p-2 text-body-sm text-muted-foreground">No files yet. What I make in the sandbox shows up here.</p>{/if}

				{#each sandbox as f (f.path)}<FilesRow file={f} />{/each}
			{:else}
				<h3 class="px-2 pt-1 pb-1 text-caption font-medium text-muted-foreground" data-testid="side-files-heading">Made in this chat</h3>

				{#if mine.length === 0}<p class="p-2 text-body-sm text-muted-foreground" data-testid="side-files-empty">{emptyOwnWords(home.browser.hasHome)}</p>{/if}

				{#each mine as f (f.path)}<FilesRow file={f} />{/each}

				{#if project}
					<h3 class="px-2 pt-3 pb-1 text-caption font-medium text-muted-foreground" data-testid="side-files-project-heading">Project <span class="font-normal">· {project.name}</span></h3>

					{#if project.files.length === 0}<p class="p-2 text-body-sm text-muted-foreground" data-testid="side-files-project-empty">No files in the project's other chats yet.</p>{/if}

					{#each project.files as f (f.path)}<FilesRow file={f} />{/each}
				{/if}
			{/if}
		</Loadable>
	{/if}

	<div class="px-2 pt-3 pb-2">
		<button aria-pressed={all} class="min-h-11 rounded-md px-1 text-caption text-muted-foreground underline underline-offset-2 hover:text-foreground lg:min-h-0" data-testid="files-all-toggle" onclick={() => (home.showAll = !all)} type="button">
			{all ? "Back to this chat's files" : 'All files'}
		</button>
	</div>
</div>
