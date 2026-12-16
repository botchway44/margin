<script lang="ts">
	/**
	 * The panel's top row, ONE strip (docs/plans/panel-tabs.md): the open tabs (a row that scrolls sideways, the active tab kept in view), then + (something new), maximize, close and the
	 * views button (Files, Tasks, Context, Logs, Runs). The row has a fixed height, so the page below never jumps when a tab opens. Tabs are a `tablist` with one tab stop: Left and Right
	 * move between them, Delete closes the one in hand; the x on a tab is for the pointer. Under 1024 px the tabs fold into one button with their count, and the list opens under the row.
	 * The menus (PanelMenuList, PanelTabsList) float over the page under this row.
	 */
	import CountBadge from '#lib/components/app/badges/CountBadge.svelte';
	import { shortcutText } from '#lib/constants/shortcut-registry.ts';
	import { panelBrowser } from '#lib/stores/panel-browser.svelte.ts';
	import { panelMenu, type PanelMenuName } from '#lib/stores/panel-menu.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { tabIcon, tabLabel, tabSlug } from '#lib/utils/panel-tab-meta.ts';
	import { roving } from '#lib/utils/roving-focus.ts';
	import ArrowsInSimpleIcon from 'phosphor-svelte/lib/ArrowsInSimpleIcon';
	import ArrowsOutSimpleIcon from 'phosphor-svelte/lib/ArrowsOutSimpleIcon';
	import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
	import RowsIcon from 'phosphor-svelte/lib/RowsIcon';
	import SquaresFourIcon from 'phosphor-svelte/lib/SquaresFourIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { MediaQuery } from 'svelte/reactivity';

	const narrow = new MediaQuery('max-width: 1023.98px');
	let strip: HTMLDivElement | undefined = $state();

	const BTN = 'inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-lg:size-11';
	const pressed = (name: PanelMenuName) => (panelMenu.open === name ? 'bg-muted text-foreground' : '');
	const label = (id: string) => {
		const item = sidePanel.items.find((i) => i.id === id);

		return item ? tabLabel(item, panelBrowser.tabs, sidePanel.doc) : '';
	};
	const active = $derived(sidePanel.active);

	// the list of tabs belongs to the narrow strip: it closes when the window grows to the row of tabs
	$effect(() => {
		if (!narrow.current && panelMenu.open === 'tabs') panelMenu.set(null);
	});

	// the active tab is always in view
	$effect(() => {
		void sidePanel.activeId;
		void sidePanel.items.length;
		strip?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});

	/** Delete closes the tab in hand; the focus goes to the tab beside it (or the + when it was the last) BEFORE the tab goes, so it never falls to the page */
	function keydown(event: KeyboardEvent, id: string) {
		if (event.key !== 'Delete' && event.key !== 'Backspace') return;

		event.preventDefault();

		const tabs = [...(strip?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
		const at = tabs.indexOf(event.currentTarget instanceof HTMLElement ? event.currentTarget : document.body);

		(tabs[at + 1] ?? tabs[at - 1] ?? document.querySelector<HTMLElement>('[data-testid="panel-new"]'))?.focus();
		sidePanel.closeTab(id);
	}

	/** Down opens a menu from its button (the menu button pattern); the button again, or Esc, closes it */
	function opener(event: KeyboardEvent, name: PanelMenuName) {
		if (event.key !== 'ArrowDown' || panelMenu.open === name) return;

		event.preventDefault();
		panelMenu.set(name);
	}
</script>

<div class="flex h-10 shrink-0 items-center gap-1 border-b border-border px-2 max-lg:h-13" data-active={active ? tabSlug(active) : ''} data-count={sidePanel.items.length} data-tabs={sidePanel.items.map(tabSlug).join(' ')} data-testid="side-strip">
	{#if narrow.current}
		<button aria-controls="side-tabs-menu" aria-expanded={panelMenu.open === 'tabs'} aria-label="Tabs, {sidePanel.items.length} open" class="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-body-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring {pressed('tabs')}" data-testid="side-tabs-button" disabled={sidePanel.items.length === 0} onclick={() => panelMenu.toggle('tabs')} onfocus={() => panelMenu.expect()} onkeydown={(event) => opener(event, 'tabs')} onpointerenter={() => panelMenu.expect()} type="button">
			<RowsIcon aria-hidden="true" class="shrink-0" size={16} /><span class="min-w-0 flex-1 truncate">{active ? label(active.id) : 'No tabs open'}</span><CountBadge count={sidePanel.items.length} tone="quiet" />
		</button>
	{:else}
		<div bind:this={strip} use:roving aria-label="Panel tabs" class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-testid="side-tabs" role="tablist">
			{#each sidePanel.items as item (item.id)}
				{@const Icon = tabIcon(item, sidePanel.doc)}
				{@const name = tabLabel(item, panelBrowser.tabs, sidePanel.doc)}

				<span class="flex h-8 min-w-24 shrink basis-40 items-center rounded-md text-body-sm {item.id === sidePanel.activeId ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60'}" data-active={item.id === sidePanel.activeId} role="presentation">
					<button aria-controls="side-content" aria-selected={item.id === sidePanel.activeId} class="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md pr-1 pl-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring" data-kind={item.kind} data-roving data-testid="side-tab-{tabSlug(item)}" onclick={() => sidePanel.selectTab(item.id)} onkeydown={(event) => keydown(event, item.id)} role="tab" title={name} type="button"><Icon aria-hidden="true" class="shrink-0" size={14} /><span class="min-w-0 truncate">{name}</span></button>

					<button aria-label="Close {name}" class="grid size-6 shrink-0 place-items-center rounded-md hover:text-foreground" data-testid="side-tab-close" onclick={() => sidePanel.closeTab(item.id)} tabindex="-1" type="button"><XIcon size={12} /></button>
				</span>
			{/each}
		</div>
	{/if}

	<button aria-controls="panel-new-menu" aria-expanded={panelMenu.open === 'new'} aria-haspopup="menu" aria-label="New tab" class="{BTN} {pressed('new')}" data-testid="panel-new" onclick={() => panelMenu.toggle('new')} onfocus={() => panelMenu.expect()} onkeydown={(event) => opener(event, 'new')} onpointerenter={() => panelMenu.expect()} title="New tab  {shortcutText('panel-new-browser')}" type="button"><PlusIcon size={16} /></button>

	<button aria-label={sidePanel.maximized ? 'Make the side panel narrower' : 'Make the side panel wider'} class={BTN} data-testid="side-panel-maximize" onclick={() => sidePanel.toggleMaximize()} title={sidePanel.maximized ? 'Back to the width you set' : 'Fill the window'} type="button">
		{#if sidePanel.maximized}<ArrowsInSimpleIcon size={16} />{:else}<ArrowsOutSimpleIcon size={16} />{/if}
	</button>

	<button aria-label="Close the side panel" class={BTN} data-testid="side-panel-close" onclick={() => sidePanel.close()} title="Close the side panel  {shortcutText('toggle-panel')}" type="button"><XIcon size={16} /></button>

	<button aria-controls="panel-views-menu" aria-expanded={panelMenu.open === 'views'} aria-haspopup="menu" aria-label="Views" class="{BTN} {pressed('views')}" data-testid="panel-views" onclick={() => panelMenu.toggle('views')} onfocus={() => panelMenu.expect()} onkeydown={(event) => opener(event, 'views')} onpointerenter={() => panelMenu.expect()} title="Views: Files, Tasks, Context, Logs  {shortcutText('panel-views')}" type="button"><SquaresFourIcon size={16} /></button>
</div>
