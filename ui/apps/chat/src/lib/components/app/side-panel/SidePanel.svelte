<script lang="ts">
	/** The panel on the right: Files, Browser, Tasks, Context (what is in the next prompt) and Logs tabs (Logs has one tab per log source, plus All), plus Runs on a scheduled run's own chat; drag its left edge to make it wider or narrower. */
	import AttachmentDocViewer from './AttachmentDocViewer.svelte';
	import BrowserPeek from './BrowserPeek.svelte';
	import FileViewer from './FileViewer.svelte';
	import LiveBrowser from './LiveBrowser.svelte';
	import LogsView from './LogsView.svelte';
	import PanelResizeHandle from './PanelResizeHandle.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import ContextView from '#lib/components/app/context/ContextView.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import AskFloatInput from '#lib/components/app/ask/AskFloatInput.svelte';
	import SelectionBar from '#lib/components/app/selection/SelectionBar.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import RunsTab from '#lib/components/app/scheduled/RunsTab.svelte';
	import { LIST_ROW_CLASS } from '#lib/constants/css-classes.constants.ts';
	import { shortcutText } from '#lib/constants/shortcut-registry.ts';
	import { type ArtifactRow, type HomeSnapshot } from '#lib/services/home.service.ts';
	import { lastHome, loadHomeCached } from '#lib/services/home-cache.ts';
	import { openTask } from '#lib/services/task-nav.ts';
	import { SIDE_PANEL_MIN, sidePanel, type SidePanelTab } from '#lib/stores/side-panel.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import ArrowsInSimpleIcon from 'phosphor-svelte/lib/ArrowsInSimpleIcon';
	import ArrowsOutSimpleIcon from 'phosphor-svelte/lib/ArrowsOutSimpleIcon';
	import CheckSquareOffsetIcon from 'phosphor-svelte/lib/CheckSquareOffsetIcon';
	import { tick } from 'svelte';
	import ClockIcon from 'phosphor-svelte/lib/ClockIcon';
	import FileCodeIcon from 'phosphor-svelte/lib/FileCodeIcon';
	import FileIcon from 'phosphor-svelte/lib/FileIcon';
	import FileTextIcon from 'phosphor-svelte/lib/FileTextIcon';
	import FolderIcon from 'phosphor-svelte/lib/FolderIcon';
	import GaugeIcon from 'phosphor-svelte/lib/GaugeIcon';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import ImageIcon from 'phosphor-svelte/lib/ImageIcon';
	import ListChecksIcon from 'phosphor-svelte/lib/ListChecksIcon';
	import QuestionIcon from 'phosphor-svelte/lib/QuestionIcon';
	import ScrollIcon from 'phosphor-svelte/lib/ScrollIcon';
	import TableIcon from 'phosphor-svelte/lib/TableIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';

	/** the last look at Home (kept across panels), so Files and Tasks show at once and refresh quietly */
	let snap = $state<HomeSnapshot | null>(lastHome());
	let handle = $state<PanelResizeHandle | null>(null);
	const dragging = $derived(handle?.isDragging() ?? false);
	/** the live page needs the desktop app; the hidden browser (the one scheduled jobs use) is shown as pictures */
	const hasLive = typeof window !== 'undefined' && Boolean(window.desktop?.browser);
	let hiddenMode = $state(false);

	const TABS: { id: SidePanelTab; label: string; icon: typeof FolderIcon }[] = [
		{ icon: FolderIcon, id: 'files', label: 'Files' },
		{ icon: GlobeIcon, id: 'browser', label: 'Browser' },
		{ icon: ListChecksIcon, id: 'tasks', label: 'Tasks' },
		{ icon: GaugeIcon, id: 'context', label: 'Context' },
		{ icon: ScrollIcon, id: 'logs', label: 'Logs' }
	];
	const RUNS_TAB: (typeof TABS)[number] = { icon: ClockIcon, id: 'runs', label: 'Runs' };
	const tabs = $derived(sidePanel.runRef ? [RUNS_TAB, ...TABS] : TABS);
	const icons = { code: FileCodeIcon, data: TableIcon, document: FileTextIcon, image: ImageIcon, other: FileIcon, web: GlobeIcon };

	/** Back from an attachment: the Files list returns and takes the focus, so a keyboard user is not left on nothing */
	async function backToFiles(): Promise<void> {
		sidePanel.doc = null;
		await tick();
		document.querySelector<HTMLElement>('[data-testid=side-files]')?.focus();
	}

	/** a look that cannot reach the store keeps what is shown; with nothing held it is the error */
	async function load(): Promise<void> {
		const next = await loadHomeCached();

		if (next.store || !snap) snap = next;
	}

	$effect(() => {
		if (!sidePanel.isOpen) return;

		void load();
		const timer = setInterval(() => void load(), 15_000);

		return () => clearInterval(timer);
	});

	const files = $derived(snap?.artifacts ?? []);
	const opened = $derived<ArtifactRow | undefined>(files.find((f) => f.path === sidePanel.file));
	const tasks = $derived((snap?.tasks ?? []).filter((t) => t.status !== 'done'));

	function age(seconds: number): string {
		const s = Date.now() / 1000 - seconds;

		return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
	}
</script>

{#if sidePanel.isOpen}
	<!-- the pill for words selected in a file or a log in the panel: "Ask about this" (docs/plans/select-and-ask.md 3.3) -->
	<SelectionBar mode="ask" />
	<!-- the small comment popover next to the selected thing, for every surface (docs/plans/floating-ask-input.md) -->
	<AskFloatInput />

	<aside style:width="{sidePanel.clamp(sidePanel.width)}px" class="sticky top-(--titlebar-h) flex h-(--app-h) shrink-0 pt-[max(0px,calc(2.75rem-var(--titlebar-h)))] border-l border-border bg-background {dragging ? 'select-none' : ''}" data-testid="side-panel">
		<PanelResizeHandle bind:this={handle} label="Resize the side panel" max={sidePanel.maxWidth()} min={SIDE_PANEL_MIN} ondrag={(on) => (on ? sidePanel.dragStart() : sidePanel.dragEnd())} onhover={(on) => sidePanel.hoverOver(on)} onreach={(d) => sidePanel.dragReach(d)} onreset={() => sidePanel.resetWidth()} onresize={(w) => sidePanel.resize(w)} onsave={() => sidePanel.saveWidth()} testid="side-panel-handle" width={sidePanel.width} />

		<div class="flex min-w-0 flex-1 flex-col">
			<div class="flex items-center gap-1 border-b border-border px-2 py-1.5">
				<!-- the tabs scroll sideways when the panel is narrow (wheel, trackpad or touch); the active tab is brought into view -->
				<div class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-testid="side-tabs" role="tablist">
					{#each tabs as t (t.id)}
						{@const Icon = t.icon}
						<button aria-selected={sidePanel.tab === t.id} class="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-body-sm {sidePanel.tab === t.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}" data-testid="side-tab-{t.id}" onclick={(event) => { sidePanel.show(t.id, t.id === 'files' ? null : sidePanel.file); event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }} role="tab" title="{t.label}  {shortcutText('panel-' + t.id)}" type="button">
							<Icon size={16} />{t.label}
						</button>
					{/each}
				</div>

				{#if sidePanel.tab === 'browser' && hasLive}
					<button class="rounded-md px-2 py-1 text-caption text-muted-foreground hover:text-foreground" data-testid="browser-mode" onclick={() => (hiddenMode = !hiddenMode)} title="The hidden browser is the one scheduled jobs use" type="button">{hiddenMode ? 'Live browser' : 'Hidden browser'}</button>
				{/if}

				<Button aria-label={sidePanel.maximized ? 'Make the side panel narrower' : 'Make the side panel wider'} class="max-lg:min-h-11 max-lg:min-w-11" data-testid="side-panel-maximize" onclick={() => sidePanel.toggleMaximize()} size="sm" title={sidePanel.maximized ? 'Back to the width you set' : 'Fill the window'} variant="ghost">
					{#if sidePanel.maximized}<ArrowsInSimpleIcon size={16} />{:else}<ArrowsOutSimpleIcon size={16} />{/if}
				</Button>

				<Button aria-label="Close the side panel" onclick={() => sidePanel.close()} size="sm" title="Close the side panel  {shortcutText('toggle-panel')}" variant="ghost"><XIcon size={16} /></Button>
			</div>

			<div class="min-h-0 flex-1">
				{#if sidePanel.tab === 'files'}
					{#if sidePanel.doc}
						<AttachmentDocViewer doc={sidePanel.doc} onback={backToFiles} />
					{:else if opened}
						{#key opened.path}
							<FileViewer file={opened} onback={() => (sidePanel.file = null)} />
						{/key}
					{:else}
						<div class="h-full overflow-auto p-2 outline-none" data-testid="side-files" tabindex="-1">
						<Loadable back={false} onretry={load} state={{ count: files.length, failed: snap !== null && snap.artifacts === null, loaded: snap !== null }} testid="side-files" what="the files">
							{#snippet skeleton()}<SkeletonRows count={5} rowClass="h-[3.25rem] rounded-lg" />{/snippet}

							{#if files.length === 0}<p class="p-2 text-body-sm text-muted-foreground">No files yet. What I make in the sandbox shows up here.</p>{/if}

							{#each files as f (f.path)}
								{@const Icon = icons[f.kind]}
								<button class="flex w-full min-w-0 items-center gap-2.5 text-left {LIST_ROW_CLASS}" data-testid="side-file" onclick={() => (sidePanel.file = f.path)} type="button">
									<span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted"><Icon size={16} /></span>

									<span class="min-w-0 flex-1">
										<span class="block truncate text-body-sm">{f.name}</span>

										<span class="block truncate text-caption text-muted-foreground">{f.path} · {age(f.modified)}</span>
									</span>
								</button>
							{/each}
						</Loadable>
						</div>
					{/if}
				{:else if sidePanel.tab === 'browser'}
					{#if hasLive && !hiddenMode}
						<LiveBrowser />
					{:else}
						<BrowserPeek />
					{/if}
				{:else if sidePanel.tab === 'runs' && sidePanel.runRef}
					<RunsTab runRef={sidePanel.runRef} />
				{:else if sidePanel.tab === 'context'}
					<div class="h-full overflow-auto" data-testid="side-context">
						<ContextView />
					</div>
				{:else if sidePanel.tab === 'logs'}
					<LogsView />
				{:else}
					<div class="h-full overflow-auto p-2" data-testid="side-tasks">
					<Loadable back={false} onretry={load} state={{ count: tasks.length, failed: snap !== null && snap.tasks === null, loaded: snap !== null }} testid="side-tasks" what="the tasks">
						{#snippet skeleton()}<SkeletonRows count={5} rowClass="h-[3.25rem] rounded-lg" />{/snippet}

						{#if tasks.length === 0}<p class="p-2 text-body-sm text-muted-foreground">Nothing on the list. When a chat has work in it, I put it here.</p>{/if}

						{#each tasks as t (t.id)}
							{@const needs = t.status === 'review' || t.status === 'input'}
							<button class="flex w-full min-w-0 items-center gap-2.5 text-left {LIST_ROW_CLASS}" onclick={() => openTask(t)} type="button">
								<span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
									{#if t.status === 'input'}<QuestionIcon size={16} />{:else if t.status === 'review'}<CheckSquareOffsetIcon size={16} />{:else}<ListChecksIcon size={16} />{/if}
								</span>

								<span class="min-w-0 flex-1">
									<span class="block truncate text-body-sm">{t.title}</span>

									<span class="block truncate text-caption {needs ? 'text-primary' : 'text-muted-foreground'}">{t.status === 'input' ? 'Needs your input' : t.status === 'review' ? 'For you to review' : t.status === 'doing' ? (t.job ? 'Scheduled' : 'Working on it') : 'To do'}</span>
								</span>
							</button>
						{/each}
					</Loadable>
					</div>
				{/if}
			</div>
		</div>
	</aside>
{/if}
