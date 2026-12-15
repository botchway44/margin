<script lang="ts">
	/**
	 * The tabs of a narrow window (under 1024 px, where the strip folds into one button with their count): a plain group of buttons (each row a button that shows its tab, with an x beside it), not a menu; the list FLOATS over the page (the live page is shown as a still while it is open). Choose a tab, or Esc, and it closes. Delete closes the tab in hand (the x is for the pointer).
	 */
	import type { BrowserPage } from '#lib/stores/panel-browser.svelte.ts';
	import type { PanelDoc } from '#lib/stores/panel-doc.ts';
	import type { PanelItem } from '#lib/stores/panel-tabs.ts';
	import { tabIcon, tabLabel } from '#lib/utils/panel-tab-meta.ts';
	import { roving } from '#lib/utils/roving-focus.ts';
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { onMount } from 'svelte';

	interface Props {
		items: PanelItem[];
		active: string | null;
		pages: BrowserPage[];
		doc: PanelDoc | null;
		onselect: (id: string) => void;
		onclose: (id: string) => void;
		ondismiss: () => void;
	}

	let { active, doc, items, onclose, ondismiss, onselect, pages }: Props = $props();
	let root = $state<HTMLElement>();

	// the ACTIVE tab takes the focus (the first row only when none is marked)
	onMount(() => (root?.querySelector<HTMLElement>('[aria-current="true"]') ?? root?.querySelector<HTMLElement>('[data-roving]'))?.focus());

	function keydown(event: KeyboardEvent) {
		if ((event.key === 'Delete' || event.key === 'Backspace') && event.target instanceof HTMLElement && event.target.dataset.tab) {
			event.preventDefault();

			// the focus goes to the next tab (or the one before, at the end) BEFORE the tab goes, so it never falls to the page
			const rows = [...(root?.querySelectorAll<HTMLElement>('[data-tab]') ?? [])];
			const at = rows.indexOf(event.target);

			(rows[at + 1] ?? rows[at - 1])?.focus();
			onclose(event.target.dataset.tab);

			return;
		}

		if (event.key !== 'Escape') return;

		event.preventDefault();
		event.stopPropagation();
		ondismiss();
	}
</script>

<div class="contents" onkeydown={keydown} role="presentation">
<div bind:this={root} use:roving={{ orientation: 'vertical' }} aria-label="Open tabs" class="flex max-h-72 w-full flex-col overflow-y-auto rounded-xl border border-(--ask-pill-edge) bg-(--ask-pill-bg) p-1 text-(--ask-pill-fg) shadow-(--elevation-raised)" data-testid="side-tabs-menu" id="side-tabs-menu" role="group">
	{#each items as item (item.id)}
		{@const Icon = tabIcon(item, doc)}
		{@const name = tabLabel(item, pages, doc)}

		<div class="flex min-h-11 items-center rounded-md {item.id === active ? 'bg-(--ask-pill-hover)' : ''}" data-testid="side-tab-row">
			<button aria-current={item.id === active ? 'true' : undefined} class="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 text-left text-body-sm outline-none hover:bg-(--ask-pill-hover) focus-visible:bg-(--ask-pill-hover)" data-roving data-tab={item.id} onclick={() => onselect(item.id)} type="button"><Icon aria-hidden="true" class="shrink-0 text-(--ask-pill-muted)" size={16} /><span class="min-w-0 truncate">{name}</span></button>

			<button aria-label="Close {name}" class="grid size-11 shrink-0 place-items-center rounded-md text-(--ask-pill-muted) hover:text-(--ask-pill-fg)" onclick={() => onclose(item.id)} tabindex="-1" type="button"><XIcon size={14} /></button>
		</div>
	{/each}
</div>
</div>
