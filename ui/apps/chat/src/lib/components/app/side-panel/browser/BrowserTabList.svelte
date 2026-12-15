<script lang="ts">
	/**
	 * The tabs of a narrow window (under 1024 px, where the tab row folds into one button with their count): the list opens INSIDE the bar and pushes the page down, because the
	 * live page is a native view above everything in the chat page, so a floating list would be hidden behind it. Choose a tab, or Esc, and it closes.
	 */
	import type { BrowserTab } from './BrowserTabsRow.svelte';
	import { roving } from '#lib/utils/roving-focus.ts';
	import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { onMount } from 'svelte';

	interface Props {
		tabs: BrowserTab[];
		active: number | null;
		onselect: (tab: number) => void;
		onclose: (tab: number) => void;
		onnew: () => void;
		ondismiss: () => void;
	}

	let { active, onclose, ondismiss, onnew, onselect, tabs }: Props = $props();
	let root = $state<HTMLElement>();

	// the ACTIVE tab takes the focus (the first row only when none is marked)
	onMount(() => (root?.querySelector<HTMLElement>('[aria-checked="true"]') ?? root?.querySelector<HTMLElement>('[data-roving]'))?.focus());

	function keydown(event: KeyboardEvent) {
		// Delete closes the tab in hand (the x is for the pointer)
		if ((event.key === 'Delete' || event.key === 'Backspace') && event.target instanceof HTMLElement && event.target.dataset.tab) {
			event.preventDefault();

			// the focus goes to the next tab (or the one before, at the end) BEFORE the tab goes, so it never falls to the page
			const rows = [...(root?.querySelectorAll<HTMLElement>('[data-tab]') ?? [])];
			const at = rows.indexOf(event.target);

			(rows[at + 1] ?? rows[at - 1] ?? root?.querySelector<HTMLElement>('[data-testid="live-tab-new"]'))?.focus();
			onclose(Number(event.target.dataset.tab));

			return;
		}

		if (event.key !== 'Escape') return;

		event.preventDefault();
		event.stopPropagation();
		ondismiss();
	}
</script>

<div bind:this={root} use:roving={{ orientation: 'vertical' }} aria-label="Browser tabs" class="mx-2 mb-1.5 flex max-h-56 flex-col overflow-y-auto rounded-lg border border-border bg-popover p-1" data-testid="live-tabs-menu" onkeydown={keydown} role="menu" tabindex="-1">
	{#each tabs as t (t.tab)}
		<div class="flex min-h-11 items-center rounded-md {t.tab === active ? 'bg-muted' : ''}" data-testid="live-tab">
			<button aria-checked={t.tab === active} class="min-h-11 min-w-0 flex-1 truncate rounded-md px-2.5 text-left text-body-sm outline-none focus-visible:bg-muted" data-roving data-tab={t.tab} onclick={() => onselect(t.tab)} role="menuitemradio" type="button">{t.title || t.url || 'New tab'}</button>

			<button aria-label="Close the tab {t.title || t.url || 'New tab'}" class="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:text-foreground" onclick={() => onclose(t.tab)} tabindex="-1" type="button"><XIcon size={14} /></button>
		</div>
	{/each}

	<button class="flex min-h-11 items-center gap-2 rounded-md px-2.5 text-left text-body-sm outline-none hover:bg-muted focus-visible:bg-muted" data-roving data-testid="live-tab-new" onclick={onnew} role="menuitem" type="button"><PlusIcon aria-hidden="true" size={16} />New tab</button>
</div>
