<script lang="ts">
	/**
	 * The Files view of the chat on screen: what THIS chat made or downloaded in its own folder, and, when the chat is in a project, what the project's other chats made.
	 * "All files" shows the whole sandbox folder instead (what this view showed before; off for every chat that comes on screen). Picking a row opens that file as a tab of its own (docs/plans/panel-tabs.md).
	 */
	import FilesRow from './FilesRow.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import type { PanelHome } from '#lib/utils/panel-home.svelte.ts';

	let { home }: { home: PanelHome } = $props();

	const sandbox = $derived(home.snap?.artifacts ?? []);
	const mine = $derived(home.mine?.files ?? []);
	const project = $derived(home.mine?.project ?? null);
	const all = $derived(home.showAll);
	const state = $derived(
		all
			? { count: sandbox.length, failed: home.snap !== null && home.snap.artifacts === null, loaded: home.snap !== null }
			: { count: mine.length + (project?.files.length ?? 0), failed: home.mineFailed, loaded: home.mine !== null }
	);
</script>

<div class="h-full overflow-auto p-2 outline-none" data-testid="side-files" tabindex="-1">
	<Loadable back={false} onretry={() => home.load()} {state} testid="side-files" what="the files">
		{#snippet skeleton()}<SkeletonRows count={5} rowClass="h-[3.25rem] rounded-lg" />{/snippet}

		{#if all}
			<p class="px-2 pt-1 pb-1 text-caption text-muted-foreground" data-testid="side-files-heading">Every file in the sandbox folder, not only this chat's.</p>

			{#if sandbox.length === 0}<p class="p-2 text-body-sm text-muted-foreground">No files yet. What I make in the sandbox shows up here.</p>{/if}

			{#each sandbox as f (f.path)}<FilesRow file={f} />{/each}
		{:else}
			<h3 class="px-2 pt-1 pb-1 text-caption font-medium text-muted-foreground" data-testid="side-files-heading">This chat</h3>

			{#if mine.length === 0}<p class="p-2 text-body-sm text-muted-foreground" data-testid="side-files-empty">No files in this chat yet. What I make or download here shows up here.</p>{/if}

			{#each mine as f (f.path)}<FilesRow file={f} />{/each}

			{#if project}
				<h3 class="px-2 pt-3 pb-1 text-caption font-medium text-muted-foreground" data-testid="side-files-project-heading">Project <span class="font-normal">· {project.name}</span></h3>

				{#if project.files.length === 0}<p class="p-2 text-body-sm text-muted-foreground" data-testid="side-files-project-empty">No files in the project's other chats yet.</p>{/if}

				{#each project.files as f (f.path)}<FilesRow file={f} />{/each}
			{/if}
		{/if}
	</Loadable>

	<div class="px-2 pt-3 pb-2">
		<button aria-pressed={all} class="min-h-11 rounded-md px-1 text-caption text-muted-foreground underline underline-offset-2 hover:text-foreground lg:min-h-0" data-testid="files-all-toggle" onclick={() => (home.showAll = !all)} type="button">
			{all ? "Back to this chat's files" : 'All files'}
		</button>
	</div>
</div>
