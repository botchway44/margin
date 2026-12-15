<script lang="ts">
	/**
	 * One of the panel strip's menus (the + and the views button): a plain list of rows, each an icon, a label and its key at the right, a thin line above a row that asks for one.
	 * It opens INSIDE the panel, under the strip, and pushes the page down: the live page is a native view above the chat page, so a floating menu would be hidden behind it.
	 * `role="menu"` with the roving focus the browser's More menu uses: the arrows walk the rows, Enter or Space picks, Esc closes (and the opener takes the focus back).
	 */
	import { shortcutText } from '#lib/constants/shortcut-registry.ts';
	import { type MenuRow, pick } from '#lib/utils/panel-menu-rows.ts';
	import { roving } from '#lib/utils/roving-focus.ts';
	import { onMount, tick } from 'svelte';

	interface Props {
		label: string;
		rows: MenuRow[];
		testid: string;
		/** the views button's rows tell which view is open */
		openIds?: string[];
		onclose: () => void;
	}

	let { label, onclose, openIds = [], rows, testid }: Props = $props();
	let root = $state<HTMLElement>();

	onMount(() => void tick().then(() => root?.querySelector<HTMLElement>('[data-roving]')?.focus()));

	function keydown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;

		event.preventDefault();
		event.stopPropagation();
		onclose();
	}
</script>

<div bind:this={root} use:roving={{ orientation: 'vertical' }} aria-label={label} class="mx-2 my-1.5 flex max-h-60 shrink-0 flex-col overflow-y-auto rounded-lg border border-border bg-popover p-1" data-testid={testid} id={testid} onkeydown={keydown} role="menu" tabindex="-1">
	{#each rows as row (row.id)}
		{@const Icon = row.icon}

		{#if row.separatorBefore}<div class="mx-1 my-1 h-px shrink-0 bg-border" role="separator"></div>{/if}

		<button class="flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-body-sm outline-none hover:bg-muted focus-visible:bg-muted max-lg:min-h-11 {openIds.includes(row.id) ? 'text-foreground' : ''}" data-roving data-testid={row.testid} onclick={() => pick(row)} role="menuitem" type="button">
			<Icon aria-hidden="true" class="shrink-0 text-muted-foreground" size={16} />{row.label}

			{#if row.shortcut}<span class="ml-auto shrink-0 text-caption text-muted-foreground max-lg:hidden">{shortcutText(row.shortcut)}</span>{/if}
		</button>
	{/each}
</div>
