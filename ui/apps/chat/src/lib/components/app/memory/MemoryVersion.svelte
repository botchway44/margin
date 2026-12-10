<script lang="ts">
	/** One version of a work file (or the file as it is now) as read-only text. Nothing here changes the file: going back to a version is a request to the model. */
	import MemoryFrame from './MemoryFrame.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { getVersion } from '#lib/services/memory-page.service.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { chatTitle, memoryLinks, sizeText, whenText } from '#lib/utils/memory-page.ts';
	import { onMount } from 'svelte';

	let { id, n, path }: { id: string; n: string; path: string } = $props();

	const latest = $derived(n === 'latest');
	const version = createMemoryLoad(() => getVersion(id, path, latest ? 'latest' : Number(n)));
	const title = $derived(latest ? `Latest of ${path}` : `Version ${n} of ${path}`);

	onMount(() => void version.load());
</script>

<MemoryFrame
	crumbs={[
		{ href: memoryLinks.list(), label: 'Memory' },
		{ href: memoryLinks.chat(id), label: chatTitle(version.data?.chatName ?? null) },
		{ href: memoryLinks.files(id), label: 'Files' },
		{ href: memoryLinks.file(id, path), label: path },
		{ label: latest ? 'Latest' : `Version ${n}` }
	]}
	subtitle={version.data
		? [sizeText(version.data.size), whenText(version.data.time)].filter(Boolean).join(' · ')
		: ''}
	testid="memory-version"
	{title}
>
	{#if version.missing}
		<p class="text-body-sm text-muted-foreground" data-testid="memory-version-gone">
			This version is not here. <a class="underline" href={memoryLinks.file(id, path)}
				>Back to the file</a
			>
		</p>
	{:else if version.view === 'error'}
		<LoadError onretry={() => version.retry()} testid="memory-version" what="this version" />
	{:else if version.view === 'loading' || !version.data}
		<div aria-busy="true" data-testid="memory-version-loading">
			<SkeletonRows count={6} gapClass="gap-2" rowClass="h-6 rounded-md" />
		</div>
	{:else if version.data.binary}
		<p class="text-body-sm text-muted-foreground" data-testid="memory-version-binary">
			This file is not plain text, so it cannot be shown here. The model can still open it.
		</p>
	{:else}
		<div class="text-body-sm break-words whitespace-pre-wrap" data-testid="memory-version-text">
			{version.data.text}
		</div>

		{#if version.data.cut}
			<p class="text-body-sm text-muted-foreground" data-testid="memory-version-cut">
				This is the first part only: the file is longer than the page shows.
			</p>
		{/if}
	{/if}
</MemoryFrame>
