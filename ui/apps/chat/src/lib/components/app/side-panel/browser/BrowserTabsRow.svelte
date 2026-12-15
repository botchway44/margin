<script lang="ts">
	/**
	 * Row 1 of the live browser's bar: the open tabs (one row that scrolls sideways, the active tab kept in view) and a + pinned at the end. The row is always there, so the
	 * page below never jumps when a tab opens. Tabs are a `tablist` with one tab stop: Left and Right move between them, Delete closes the one in hand; the x on a tab is for the pointer.
	 */
	import { roving } from '#lib/utils/roving-focus.ts';
	import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';

	export interface BrowserTab {
		tab: number;
		url: string;
		title: string;
	}

	interface Props {
		tabs: BrowserTab[];
		active: number | null;
		onselect: (tab: number) => void;
		onclose: (tab: number) => void;
		onnew: () => void;
	}

	let { active, onclose, onnew, onselect, tabs }: Props = $props();
	let strip: HTMLDivElement | undefined = $state();

	// the active tab is always in view
	$effect(() => {
		void active;
		void tabs.length;
		strip?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});

	function keydown(event: KeyboardEvent, tab: number) {
		if (event.key === 'Delete' || event.key === 'Backspace') {
			event.preventDefault();
			onclose(tab);
		}
	}
</script>

<div class="flex h-7 items-center gap-1 px-2" data-testid="live-tabs-row">
	<div bind:this={strip} use:roving aria-label="Browser tabs" class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-testid="live-tabs" role="tablist">
		{#each tabs as t (t.tab)}
			<span class="flex h-6 w-40 shrink-0 items-center rounded-md text-caption max-xl:w-32 {t.tab === active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60'}" data-active={t.tab === active} data-testid="live-tab" role="presentation">
				<button aria-selected={t.tab === active} class="h-6 min-w-0 flex-1 truncate rounded-md pl-2 pr-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring" data-roving onclick={() => onselect(t.tab)} onkeydown={(event) => keydown(event, t.tab)} role="tab" title={t.url} type="button">{t.title || t.url || 'New tab'}</button>

				<button aria-label="Close the tab {t.title || t.url || 'New tab'}" class="grid h-6 w-6 shrink-0 place-items-center rounded-md hover:text-foreground" onclick={() => onclose(t.tab)} tabindex="-1" type="button"><XIcon size={11} /></button>
			</span>
		{/each}
	</div>

	<button aria-label="New tab" class="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" data-testid="live-tab-new" onclick={onnew} title="New tab" type="button"><PlusIcon size={14} /></button>
</div>
