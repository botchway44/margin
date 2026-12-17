<script lang="ts">
	/**
	 * Where the Files browser is: "This chat / charts / 2026", each piece a button back to that folder, the last one the folder on screen. Below 1024 px there is no room for
	 * the whole path, so it is an Up button and the folder's name (44 px targets). The same words and the same moves, so one is never a different thing from the other.
	 */
	import RevealButton from './RevealButton.svelte';
	import { crumbs, displayName, folderName, isRoot, revealLabel } from '#lib/utils/files-path.ts';
	import ArrowUpIcon from 'phosphor-svelte/lib/ArrowUpIcon';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
	import { MediaQuery } from 'svelte/reactivity';

	/** `open`: the folder on screen as `@chat/<id>/<path>`, for "Show folder in Finder" (empty: none, e.g. "Earlier files") */
	let { ongo, onup, open = '', path }: { ongo: (path: string) => void; onup: () => void; open?: string; path: string } = $props();

	const narrow = new MediaQuery('max-width: 1023.98px');
	const pieces = $derived(crumbs(path));
</script>

<nav aria-label="Folder path" class="flex min-h-11 items-center px-1 lg:min-h-8" data-testid="files-path">
	{#if narrow.current}
		{#if !isRoot(path)}
			<button aria-label="Up one folder" class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted/60 focus-visible:outline-none" data-testid="files-up" onclick={onup} type="button"><ArrowUpIcon size={16} /></button>
		{/if}

		<span aria-current="location" class="min-w-0 flex-1 truncate px-2 text-body-sm font-medium [unicode-bidi:isolate]" data-testid="files-folder-name" dir="auto" title={folderName(path)}>{displayName(folderName(path))}</span>
	{:else}
		<ol class="flex min-w-0 flex-wrap items-center gap-x-0.5 text-caption" data-testid="files-crumbs">
			{#each pieces as piece, n (piece.path)}
				<li class="flex min-w-0 items-center gap-0.5">
					{#if n > 0}<CaretRightIcon class="shrink-0 text-muted-foreground" size={10} />{/if}

					{#if n === pieces.length - 1}
						<span aria-current="location" class="max-w-40 truncate px-1.5 py-0.5 font-medium [unicode-bidi:isolate]" data-testid="files-crumb-current" dir="auto" title={piece.label}>{displayName(piece.label)}</span>
					{:else}
						<button class="max-w-40 truncate rounded px-1.5 py-0.5 text-muted-foreground [unicode-bidi:isolate] hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted/60 focus-visible:outline-none" data-testid="files-crumb" dir="auto" onclick={() => ongo(piece.path)} title={piece.label} type="button">{displayName(piece.label)}</button>
					{/if}
				</li>
			{/each}
		</ol>
	{/if}

	{#if open}<span class="ml-auto shrink-0"><RevealButton label={isRoot(path) ? 'Show this chat\'s folder in Finder' : revealLabel(folderName(path), 'folder')} {open} placement="bar" /></span>{/if}
</nav>
