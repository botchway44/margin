<script lang="ts">
	/**
	 * One icon button of the Ask pill (docs/plans/ask-pill.md): a 36 px square (44 px on a touch width), a white line icon on the pill's dark fill, a slightly lighter
	 * square behind it while it is the tool in use, and a small dark label ABOVE it with its name and, in a muted line, what it does. The label is also the button's `aria-label`,
	 * so a screen reader hears it and a pointer sees it; it fades in (100 ms) on hover or keyboard focus and is never shown on a touch width, where there is no hover.
	 */
	import type { Snippet } from 'svelte';

	interface Props {
		/** the button's name: its `aria-label` and the first line of the tip */
		label: string;
		/** a muted second line of the tip: what it does, or its shortcut */
		sub?: string;
		/** the tool in use: a lighter square behind it, and `aria-pressed` */
		active?: boolean;
		/** set for a button that is on or off (a tool); leave out for one that just does something */
		pressed?: boolean;
		disabled?: boolean;
		testid: string;
		/** a menu button: says a menu is open */
		expanded?: boolean;
		haspopup?: boolean;
		/** the tip is not shown (a menu of this button is open) */
		quiet?: boolean;
		tabindex?: number;
		onclick: () => void;
		children: Snippet;
		/** a text button (Add to chat) is wider and has its own words */
		wide?: boolean;
	}

	let { active = false, children, disabled = false, expanded, haspopup = false, label, onclick, pressed, quiet = false, sub, tabindex = 0, testid, wide = false }: Props = $props();
</script>

<span class="group/tip relative inline-flex">
	<button
		aria-expanded={expanded}
		aria-haspopup={haspopup ? 'menu' : undefined}
		aria-label={label}
		aria-pressed={pressed}
		class="inline-flex items-center justify-center rounded-lg text-(--ask-pill-fg) transition-colors duration-100 outline-none hover:bg-(--ask-pill-hover) focus-visible:ring-2 focus-visible:ring-white/70 disabled:pointer-events-none disabled:opacity-40 {wide ? 'h-9 gap-1.5 rounded-full bg-(--ask-pill-hover) px-3.5 text-body-sm font-medium max-lg:h-11 max-lg:px-4' : 'size-9 max-lg:size-11'} {active ? 'bg-(--ask-pill-active)' : ''}"
		data-active={active ? '' : undefined}
		data-testid={testid}
		{disabled}
		{onclick}
		{tabindex}
		type="button"
	>
		{@render children()}
	</button>

	{#if !quiet}
		<span
			aria-hidden="true"
			class="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 w-max max-w-56 -translate-x-1/2 rounded-md bg-black px-2 py-1 text-center text-caption text-(--ask-pill-fg) opacity-0 shadow-(--elevation-raised) transition-opacity duration-100 group-focus-within/tip:opacity-100 group-hover/tip:opacity-100 max-lg:hidden"
			data-testid="{testid}-tip"
			role="tooltip"
		>
			{label}
			{#if sub}
				<span class="block text-(--ask-pill-muted)">{sub}</span>
			{/if}
		</span>
	{/if}
</span>
