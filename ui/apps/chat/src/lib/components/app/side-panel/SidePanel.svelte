<script lang="ts">
	/**
	 * The panel on the right: one strip of tabs (browser pages, files you opened, and the views Files, Tasks, Context, Logs and Runs) over what the active tab shows; drag its left edge to make
	 * it wider or narrower. The + and the views button open a plain dark menu that floats over the page under the strip (docs/plans/panel-tabs.md).
	 */
	import PanelContent from './PanelContent.svelte';
	import PanelMenuList from './PanelMenuList.svelte';
	import PanelResizeHandle from './PanelResizeHandle.svelte';
	import PanelStrip from './PanelStrip.svelte';
	import PanelTabsList from './PanelTabsList.svelte';
	import AskFloatInput from '#lib/components/app/ask/AskFloatInput.svelte';
	import SelectionBar from '#lib/components/app/selection/SelectionBar.svelte';
	import { useChat } from '#lib/services/browser-call.ts';
	import { conversationsStore } from '#lib/stores/index.ts';
	import { panelBrowser } from '#lib/stores/panel-browser.svelte.ts';
	import { panelMenu, type PanelMenuName } from '#lib/stores/panel-menu.svelte.ts';
	import { SIDE_PANEL_MIN, sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { PanelHome } from '#lib/utils/panel-home.svelte.ts';
	import { newRows, viewRows } from '#lib/utils/panel-menu-rows.ts';
	import { tick, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';

	const OPENER: Record<PanelMenuName, string> = { new: 'panel-new', tabs: 'side-tabs-button', views: 'panel-views' };

	let handle = $state<PanelResizeHandle | null>(null);
	const dragging = $derived(handle?.isDragging() ?? false);
	const home = new PanelHome();
	const narrow = new MediaQuery('max-width: 1023.98px');
	const hasLive = typeof window !== 'undefined' && Boolean(window.desktop?.browser);

	useChat(() => conversationsStore.activeConversation?.id ?? null);

	// the Files tab belongs to the chat on screen
	$effect(() => home.setChat(conversationsStore.activeConversation?.id ?? null));

	// Files and Tasks show the last look at Home at once and refresh quietly
	$effect(() => (sidePanel.isOpen ? home.watch() : undefined));

	// the browser pages of the chat on screen, read now and then while the panel is open (again at once when another chat comes on screen)
	$effect(() => {
		void sidePanel.chatKey;

		if (!sidePanel.isOpen || !hasLive) return;

		return panelBrowser.watch();
	});

	// a menu does not outlive the panel, and the tab list does not outlive the last tab
	$effect(() => {
		if (!sidePanel.isOpen || (panelMenu.open === 'tabs' && sidePanel.items.length === 0)) panelMenu.set(null);
	});

	// another chat comes on screen: the menu that was open belongs to the one before
	$effect(() => {
		void sidePanel.chatKey;
		untrack(() => panelMenu.set(null));
	});

	/** A press anywhere outside the open menu and its opener closes it (over a browser tab the page is a still picture while a menu is open, so a press on it reaches this page too) */
	function outside(event: PointerEvent) {
		if (panelMenu.open === null || !(event.target instanceof Element)) return;

		if (event.target.closest(`[data-testid="${OPENER[panelMenu.open]}"], #panel-new-menu, #panel-views-menu, #side-tabs-menu`)) return;

		panelMenu.set(null);
	}

	/** Esc, or the opener again: the menu closes and its button takes the focus back */
	async function closeMenu(name: PanelMenuName) {
		panelMenu.set(null);
		await tick();
		document.querySelector<HTMLElement>(`[data-testid="${OPENER[name]}"]`)?.focus();
	}
</script>

<svelte:window onpointerdowncapture={outside} />

{#if sidePanel.isOpen}
	<!-- the pill for words selected in a file or a log in the panel: "Ask about this" (docs/plans/select-and-ask.md 3.3) -->
	<SelectionBar mode="ask" />
	<!-- the small comment popover next to the selected thing, for every surface (docs/plans/floating-ask-input.md) -->
	<AskFloatInput />

	<aside style:width="{sidePanel.clamp(sidePanel.width)}px" class="sticky top-(--titlebar-h) flex h-(--app-h) shrink-0 pt-[max(0px,calc(2.75rem-var(--titlebar-h)))] border-l border-border bg-background {dragging ? 'select-none' : ''}" data-testid="side-panel">
		<PanelResizeHandle bind:this={handle} label="Resize the side panel" max={sidePanel.maxWidth()} min={SIDE_PANEL_MIN} ondrag={(on) => (on ? sidePanel.dragStart() : sidePanel.dragEnd())} onhover={(on) => sidePanel.hoverOver(on)} onreach={(d) => sidePanel.dragReach(d)} onreset={() => sidePanel.resetWidth()} onresize={(w) => sidePanel.resize(w)} onsave={() => sidePanel.saveWidth()} testid="side-panel-handle" width={sidePanel.width} />

		<div class="flex min-w-0 flex-1 flex-col">
			<PanelStrip />

			<!-- the menus FLOAT over the page under the strip: nothing is pushed (the live page is shown as a still picture while one is open: utils/menu-still.ts) -->
			{#if panelMenu.open !== null}
				<div class="relative z-30 h-0" data-testid="panel-menu-anchor">
					<div class="absolute top-1 right-2 {panelMenu.open === 'tabs' ? 'left-2' : ''}">
						{#if panelMenu.open === 'new'}
							<PanelMenuList label="New" onclose={() => void closeMenu('new')} rows={newRows()} testid="panel-new-menu" />
						{:else if panelMenu.open === 'views'}
							<PanelMenuList label="Views" onclose={() => void closeMenu('views')} openIds={sidePanel.items.flatMap((i) => (i.kind === 'view' ? [i.view] : []))} rows={viewRows(sidePanel.runRef !== null)} testid="panel-views-menu" />
						{:else}
							<PanelTabsList active={sidePanel.activeId} doc={sidePanel.doc} items={sidePanel.items} onclose={(id) => sidePanel.closeTab(id)} ondismiss={() => void closeMenu('tabs')} onselect={(id) => { panelMenu.set(null); sidePanel.selectTab(id); }} pages={panelBrowser.tabs} />
						{/if}
					</div>
				</div>
			{/if}

			<div class="min-h-0 flex-1" data-testid="side-content" id="side-content" role={narrow.current || sidePanel.active === null ? undefined : 'tabpanel'}>
				<PanelContent {home} />
			</div>
		</div>
	</aside>
{/if}
