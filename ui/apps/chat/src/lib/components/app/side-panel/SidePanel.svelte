<script lang="ts">
	/** The panel on the right: Files, Browser and Tasks tabs; drag its left edge to make it wider or narrower. */
	import BrowserPeek from './BrowserPeek.svelte';
	import FileViewer from './FileViewer.svelte';
	import LiveBrowser from './LiveBrowser.svelte';
	import LogsView from './LogsView.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { type ArtifactRow, type HomeSnapshot, loadHome } from '#lib/services/home.service.ts';
	import { openTask } from '#lib/services/task-nav.ts';
	import { sidePanel,type SidePanelTab } from '#lib/stores/side-panel.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import CheckSquareOffsetIcon from 'phosphor-svelte/lib/CheckSquareOffsetIcon';
	import FileCodeIcon from 'phosphor-svelte/lib/FileCodeIcon';
	import FileIcon from 'phosphor-svelte/lib/FileIcon';
	import FileTextIcon from 'phosphor-svelte/lib/FileTextIcon';
	import FolderIcon from 'phosphor-svelte/lib/FolderIcon';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import ImageIcon from 'phosphor-svelte/lib/ImageIcon';
	import ListChecksIcon from 'phosphor-svelte/lib/ListChecksIcon';
	import QuestionIcon from 'phosphor-svelte/lib/QuestionIcon';
	import ScrollIcon from 'phosphor-svelte/lib/ScrollIcon';
	import TableIcon from 'phosphor-svelte/lib/TableIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';

	let snap = $state<HomeSnapshot | null>(null);
	let dragging = $state(false);
	/** the live page needs the desktop app; the hidden browser (the one scheduled jobs use) is shown as pictures */
	const hasLive = typeof window !== 'undefined' && Boolean(window.desktop?.browser);
	let hiddenMode = $state(false);

	const TABS: { id: SidePanelTab; label: string; icon: typeof FolderIcon }[] = [
		{ icon: FolderIcon, id: 'files', label: 'Files' },
		{ icon: GlobeIcon, id: 'browser', label: 'Browser' },
		{ icon: ListChecksIcon, id: 'tasks', label: 'Tasks' },
		{ icon: ScrollIcon, id: 'logs', label: 'Logs' }
	];
	const icons = { code: FileCodeIcon, data: TableIcon, document: FileTextIcon, image: ImageIcon, other: FileIcon, web: GlobeIcon };

	$effect(() => {
		if (!sidePanel.isOpen) return;

		void loadHome().then((s) => (snap = s));
		const timer = setInterval(() => void loadHome().then((s) => (snap = s)), 15_000);

		return () => clearInterval(timer);
	});

	const files = $derived(snap?.artifacts ?? []);
	const opened = $derived<ArtifactRow | undefined>(files.find((f) => f.path === sidePanel.file));
	const tasks = $derived((snap?.tasks ?? []).filter((t) => t.status !== 'done'));

	function startDrag(event: PointerEvent) {
		dragging = true;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	}

	function drag(event: PointerEvent) {
		if (dragging) sidePanel.resize(window.innerWidth - event.clientX);
	}

	function endDrag() {
		if (!dragging) return;

		dragging = false;
		sidePanel.saveWidth();
	}

	function keyResize(event: KeyboardEvent) {
		if (event.key === 'ArrowLeft') sidePanel.resize(sidePanel.width + 24);
		else if (event.key === 'ArrowRight') sidePanel.resize(sidePanel.width - 24);
		else return;

		event.preventDefault();
		sidePanel.saveWidth();
	}

	function age(seconds: number): string {
		const s = Date.now() / 1000 - seconds;

		return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
	}
</script>

{#if sidePanel.isOpen}
	<aside style:width="{sidePanel.clamp(sidePanel.width)}px" class="sticky top-0 flex h-dvh shrink-0 border-l border-border bg-background {dragging ? 'select-none' : ''}" data-testid="side-panel">
		<!-- the handle: drag it (or focus it and use the arrow keys) to change the width; a focusable separator is the ARIA pattern for this -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
		<div
			aria-label="Resize the side panel"
			aria-orientation="vertical"
			aria-valuemax={1200}
			aria-valuemin={320}
			aria-valuenow={sidePanel.width}
			class="group absolute inset-y-0 -left-1.5 z-10 w-3 cursor-col-resize"
			data-testid="side-panel-handle"
			onkeydown={keyResize}
			onpointercancel={endDrag}
			onpointerdown={startDrag}
			onpointermove={drag}
			onpointerup={endDrag}
			role="separator"
			tabindex="0"
		>
			<div class="mx-auto h-full w-px transition-colors group-hover:bg-foreground/30 {dragging ? 'bg-foreground/50' : ''}"></div>
		</div>

		<div class="flex min-w-0 flex-1 flex-col">
			<div class="flex items-center gap-1 border-b border-border px-2 py-1.5">
				{#each TABS as t (t.id)}
					{@const Icon = t.icon}
					<button aria-selected={sidePanel.tab === t.id} class="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-body-sm {sidePanel.tab === t.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}" onclick={() => sidePanel.show(t.id, t.id === 'files' ? null : sidePanel.file)} role="tab" type="button">
						<Icon size={16} />{t.label}
					</button>
				{/each}

				<span class="flex-1"></span>

				{#if sidePanel.tab === 'browser' && hasLive}
					<button class="rounded-md px-2 py-1 text-caption text-muted-foreground hover:text-foreground" data-testid="browser-mode" onclick={() => (hiddenMode = !hiddenMode)} title="The hidden browser is the one scheduled jobs use" type="button">{hiddenMode ? 'Live browser' : 'Hidden browser'}</button>
				{/if}

				<Button aria-label="Close the side panel" onclick={() => sidePanel.close()} size="sm" variant="ghost"><XIcon size={16} /></Button>
			</div>

			<div class="min-h-0 flex-1">
				{#if sidePanel.tab === 'files'}
					{#if opened}
						<FileViewer file={opened} onback={() => (sidePanel.file = null)} />
					{:else}
						<div class="h-full overflow-auto p-2" data-testid="side-files">
							{#if snap && files.length === 0}<p class="p-2 text-body-sm text-muted-foreground">No files yet. What I make in the sandbox shows up here.</p>{/if}

							{#each files as f (f.path)}
								{@const Icon = icons[f.kind]}
								<button class="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-muted" data-testid="side-file" onclick={() => (sidePanel.file = f.path)} type="button">
									<span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted"><Icon size={16} /></span>

									<span class="min-w-0 flex-1">
										<span class="block truncate text-body-sm">{f.name}</span>

										<span class="block truncate text-caption text-muted-foreground">{f.path} · {age(f.modified)}</span>
									</span>
								</button>
							{/each}
						</div>
					{/if}
				{:else if sidePanel.tab === 'browser'}
					{#if hasLive && !hiddenMode}
						<LiveBrowser />
					{:else}
						<BrowserPeek />
					{/if}
				{:else if sidePanel.tab === 'logs'}
					<LogsView />
				{:else}
					<div class="h-full overflow-auto p-2">
						{#if snap && tasks.length === 0}<p class="p-2 text-body-sm text-muted-foreground">Nothing on the list. When a chat has work in it, I put it here.</p>{/if}

						{#each tasks as t (t.id)}
							{@const needs = t.status === 'review' || t.status === 'input'}
							<button class="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-muted" onclick={() => openTask(t)} type="button">
								<span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
									{#if t.status === 'input'}<QuestionIcon size={16} />{:else if t.status === 'review'}<CheckSquareOffsetIcon size={16} />{:else}<ListChecksIcon size={16} />{/if}
								</span>

								<span class="min-w-0 flex-1">
									<span class="block truncate text-body-sm">{t.title}</span>

									<span class="block truncate text-caption {needs ? 'text-primary' : 'text-muted-foreground'}">{t.status === 'input' ? 'Needs your input' : t.status === 'review' ? 'For you to review' : t.status === 'doing' ? (t.job ? 'Scheduled' : 'Working on it') : 'To do'}</span>
								</span>
							</button>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	</aside>
{/if}
