<script lang="ts">
	/**
	 * The live browser's Ask menu (docs/plans/select-and-ask.md 3.8): three rows, each a label and ONE short line, so a person picks what to ask about before anything
	 * else is shown. It is a menu IN the panel, not a popup over it: the live page is a native view above everything in the chat page, so a floating menu would
	 * be hidden behind it. Opening it pushes the page down by its own height (the panel follows); choosing a row, or Escape, closes it.
	 */
	import BoundingBoxIcon from 'phosphor-svelte/lib/BoundingBoxIcon';
	import ChatCircleTextIcon from 'phosphor-svelte/lib/ChatCircleTextIcon';
	import CursorClickIcon from 'phosphor-svelte/lib/CursorClickIcon';
	import TextAaIcon from 'phosphor-svelte/lib/TextAaIcon';
	import { onMount } from 'svelte';

	export type AskBrowserChoice = 'pick' | 'words' | 'area' | 'page';

	interface Props {
		onchoose: (choice: AskBrowserChoice) => void;
		onclose: () => void;
	}

	let { onchoose, onclose }: Props = $props();
	let root = $state<HTMLElement>();

	const ROWS: { id: AskBrowserChoice; label: string; line: string; icon: typeof TextAaIcon }[] = [
		{ icon: CursorClickIcon, id: 'pick', label: 'Pick sections', line: 'Point at paragraphs, headings, rows on the page' },
		{ icon: TextAaIcon, id: 'words', label: 'Selected words', line: 'What you selected on this page' },
		{ icon: BoundingBoxIcon, id: 'area', label: 'An area of the page', line: 'Drag a box or draw on a still picture' },
		{ icon: ChatCircleTextIcon, id: 'page', label: 'This whole page', line: 'The words of the whole page' }
	];

	onMount(() => root?.querySelector<HTMLElement>('[role="menuitem"]')?.focus());

	// the arrows move between the rows, Escape closes (the button that opened it takes the focus back)
	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			onclose();

			return;
		}

		const rows = [...(root?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
		const at = rows.indexOf(document.activeElement as HTMLElement);
		const next = event.key === 'ArrowDown' ? at + 1 : event.key === 'ArrowUp' ? at - 1 : null;

		if (next === null) return;

		event.preventDefault();
		rows[(next + rows.length) % rows.length]?.focus();
	}
</script>

<div bind:this={root} aria-label="Ask about this page" class="flex flex-col gap-0.5 rounded-lg border border-border bg-popover p-1" data-testid="ask-menu" {onkeydown} role="menu" tabindex="-1">
	{#each ROWS as row (row.id)}
		{@const Icon = row.icon}
		<button class="flex min-h-11 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none" data-testid="ask-menu-{row.id}" onclick={() => onchoose(row.id)} role="menuitem" type="button">
			<Icon aria-hidden="true" class="shrink-0 text-muted-foreground" size={18} />

			<span class="min-w-0 flex-1">
				<span class="block truncate text-body-sm font-medium" data-testid="ask-menu-label">{row.label}</span>

				<span class="block truncate text-caption text-muted-foreground" data-testid="ask-menu-line">{row.line}</span>
			</span>
		</button>
	{/each}
</div>
