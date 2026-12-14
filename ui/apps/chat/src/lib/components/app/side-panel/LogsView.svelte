<script lang="ts">
	/**
	 * Every log Margin keeps, read in the app: one tab per source (the store lists them, `GET /api/logs/sources`) plus "All",
	 * which merges the sources that start their lines with a time. The newest page is read first, "Show earlier lines" pages
	 * upwards, and Follow asks only for what was written since (never the whole file again).
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import AskPanelPicture from '#lib/components/app/ask/AskPanelPicture.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonText from '#lib/components/app/misc/SkeletonText.svelte';
	import { STORE_URL } from '#lib/services/remote-db.ts';
	import { applyRefresh, type LogPage, type LogSource, prependLines, tabsFor, type TailQuery,tailUrl } from '#lib/utils/log-sources.ts';
	import { LOAD_TIMEOUT_MS } from '#lib/utils/store-timeout.ts';
	import FolderOpenIcon from 'phosphor-svelte/lib/FolderOpenIcon';
	import { onDestroy, onMount, tick } from 'svelte';

	let sources = $state<LogSource[]>([]);
	let file = $state('all');
	let lines = $state<string[] | null>(null);
	let before = $state<number | null>(null);
	let end = $state<number | null>(null);
	let name = $state<string | undefined>();
	let error = $state('');
	let follow = $state(true);
	/** a still picture of the log is on: it is not read again or scrolled until it is gone, so the picture and the words stay the same moment */
	let stilled = $state(false);
	let box: HTMLPreElement | undefined = $state();
	let timer: ReturnType<typeof setInterval> | undefined;
	const desktop = typeof window !== 'undefined' ? window.desktop : undefined;
	const tabs = $derived(tabsFor(sources));
	const merged = $derived(file === 'all');

	async function fetchPage(query: TailQuery): Promise<LogPage> {
		const response = await fetch(tailUrl(STORE_URL, query), { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
		const data: Partial<LogPage> & { error?: string } = await response.json();

		if (!response.ok) throw new Error(String(data.error ?? response.status));

		return { before: data.before ?? null, end: data.end ?? 0, lines: data.lines ?? [], name: data.name, reset: data.reset };
	}

	async function loadSources() {
		try {
			const response = await fetch(`${STORE_URL}/api/logs/sources`, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
			const data: { sources?: LogSource[] } = await response.json();

			sources = data.sources ?? [];
		} catch {
			/* the lines request says the store is unreachable */
		}
	}

	function stick() {
		if (follow) requestAnimationFrame(() => box && (box.scrollTop = box.scrollHeight));
	}

	/** The first read of a tab: its newest page. */
	async function open(id: string) {
		file = id;
		lines = null;

		try {
			const page = await fetchPage({ file: id });

			if (file !== id) return; // another tab was picked while this loaded

			lines = page.lines;
			before = page.before;
			end = page.end;
			name = page.name;
			error = '';
		} catch (failure) {
			error = failure instanceof TypeError ? 'The chat store is not running, so the logs cannot be read here. Use "Folder".' : String(failure instanceof Error ? failure.message : failure);
		}

		stick();
	}

	/** Follow: only what was written since the last read ("All" has no byte cursor, so it re-reads its newest page). */
	async function refresh() {
		if (lines === null || (!merged && end === null)) return;

		const id = file;

		try {
			const page = await fetchPage(merged ? { file: id } : { after: end, file: id });

			if (file !== id || lines === null) return;

			if (merged) {
				lines = page.lines;
			} else {
				const next = applyRefresh(lines, page, name);

				lines = next.lines;
				end = page.end;
				name = page.name ?? name;

				if (next.replaced) before = page.before;
			}

			error = '';
		} catch {
			return; // the next tick tries again; the lines on screen stay
		}

		stick();
	}

	async function loadEarlier() {
		if (before === null || lines === null) return;

		const id = file;
		const height = box?.scrollHeight ?? 0;

		try {
			const page = await fetchPage({ before, file: id });

			if (file !== id || lines === null) return;

			lines = prependLines(page.lines, lines);
			before = page.before;
			await tick();

			if (box) box.scrollTop = box.scrollHeight - height; // what was being read stays where it was
		} catch (failure) {
			error = String(failure instanceof Error ? failure.message : failure);
		}
	}

	onMount(() => {
		void loadSources();
		void open('all');
		timer = setInterval(() => {
			if (stilled) return;

			void refresh();
			void loadSources();
		}, 3000);
	});
	onDestroy(() => clearInterval(timer));
</script>

<div class="flex h-full min-h-0 flex-col" data-testid="logs-view">
	<div class="flex items-center gap-1.5 border-b border-border px-3 py-2">
		<div class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" data-testid="logs-tabs" role="tablist" style="scrollbar-width: none">
			{#each tabs as tab (tab.id)}
				<button
					aria-selected={file === tab.id}
					class="shrink-0 rounded-md px-2.5 py-1 text-body-sm whitespace-nowrap {file === tab.id ? 'bg-muted text-foreground' : tab.empty ? 'text-muted-foreground/60 hover:text-foreground' : 'text-muted-foreground hover:text-foreground'}"
					data-testid="logs-tab-{tab.id}"
					onclick={() => void open(tab.id)}
					role="tab"
					type="button">{tab.label}</button>
			{/each}
		</div>

		<label class="flex shrink-0 items-center gap-1 text-caption text-muted-foreground"><input bind:checked={follow} type="checkbox" /> Follow</label>

		{#if desktop?.services}
			<Button class="shrink-0" onclick={() => desktop?.services?.run('open', { name: 'logs' }).catch(() => {})} size="sm" variant="ghost"><FolderOpenIcon size={16} /> Folder</Button>
		{/if}
	</div>

	{#if error && lines !== null}<p class="px-3 pt-2 text-caption text-destructive">{error}</p>{/if}

	{#if lines === null && error}
		<div class="p-3"><LoadError back={false} onretry={() => void open(file)} testid="logs" what="the logs" /></div>
	{:else if lines === null}
		<div aria-busy="true" class="min-h-0 flex-1 p-3" data-testid="logs-loading"><SkeletonText lineClass="h-[0.9rem]" lines={10} /></div>
	{:else}
		<div class="flex min-h-0 flex-1 flex-col">
			{#if before !== null}
				<button class="border-b border-border px-3 py-1.5 text-left text-caption text-muted-foreground hover:text-foreground" data-testid="logs-earlier" onclick={() => void loadEarlier()} type="button">Show earlier lines</button>
			{/if}

			<AskPanelPicture onstill={(on) => (stilled = on)} surface={{ from: 'log', title: `Log: ${file}`, where: file }}>
				<pre bind:this={box} class="min-h-0 flex-1 overflow-auto p-3 font-mono text-caption-sm leading-relaxed whitespace-pre-wrap" data-ask-from="log" data-ask-part={lines.length ? `log:${file}` : undefined} data-ask-title="Log: {file}" data-source={file} data-testid="logs-lines">{lines.length ? lines.join('\n') : merged ? 'Nothing written yet in the logs that carry a time. Open a tab to read the others.' : 'Nothing written yet.'}</pre>
			</AskPanelPicture>
		</div>
	{/if}
</div>
