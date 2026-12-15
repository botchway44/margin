<script lang="ts">
	/**
	 * One icon button of the Ask pill (docs/plans/ask-pill.md): a 36 px square (44 px on a touch width), a white line icon on the pill's dark fill, a slightly lighter
	 * square behind it while it is the tool in use, and a small dark label ABOVE it with its name and, in a muted line, what it does. The label is also the button's `aria-label`,
	 * so a screen reader hears it and a pointer sees it; it fades in (100 ms) on hover or keyboard focus and is never shown on a touch width, where there is no hover.
	 */
	import { getContext, type Snippet } from 'svelte';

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
		/** the first and last button of the pill: their tip lines up with the pill's edge, so it never reaches past its surface */
		edge?: 'start' | 'end';
		/** a text button (Add to chat) is wider and has its own words */
		wide?: boolean;
	}

	/** the strip of the live browser has no room above for a tip (the native page would cover it): it asks for the tip's words to be shown in its own line instead */
	const tipSink = getContext<((text: string | null) => void) | undefined>('ask-pill-tip-sink');
	const tipText = () => (sub ? `${label}: ${sub}` : label);

	let { active = false, children, disabled = false, edge, expanded, haspopup = false, label, onclick, pressed, quiet = false, sub, tabindex = 0, testid, wide = false }: Props = $props();
</script>

<span class="group/tip relative inline-flex">
	<button
		aria-expanded={expanded}
		aria-haspopup={haspopup ? 'menu' : undefined}
		aria-label={label}
		aria-pressed={pressed}
		class="inline-flex items-center justify-center rounded-lg text-(--ask-pill-fg) transition-colors duration-100 outline-none hover:bg-(--ask-pill-hover) focus-visible:ring-2 focus-visible:ring-white/70 disabled:pointer-events-none disabled:opacity-40 {wide ? 'h-9 gap-1.5 rounded-full bg-(--ask-pill-hover) px-3 text-body-sm font-medium max-lg:h-11 max-lg:px-4' : 'size-9 max-lg:size-11'} {active ? 'bg-(--ask-pill-active)' : ''}"
		data-active={active ? '' : undefined}
		data-testid={testid}
		{disabled}
		onblur={() => tipSink?.(null)}
		{onclick}
		onfocus={() => tipSink?.(tipText())}
		onpointerenter={() => tipSink?.(tipText())}
		onpointerleave={() => tipSink?.(null)}
		{tabindex}
		type="button"
	>
		{@render children()}
	</button>

	{#if !quiet && !tipSink}
		<span
			aria-hidden="true"
			class="pointer-events-none absolute bottom-full z-30 mb-2 hidden w-max max-w-56 rounded-md {edge === 'start' ? 'left-0' : edge === 'end' ? 'right-0 text-right' : 'left-1/2 -translate-x-1/2'} bg-black px-2 py-1 text-center text-caption text-(--ask-pill-fg) shadow-(--elevation-raised) group-focus-within/tip:block group-hover/tip:block ask-pill-tip max-lg:!hidden"
			data-tip={testid}
			role="tooltip"
		>
			{label}
			{#if sub}
				<span class="block text-(--ask-pill-muted)">{sub}</span>
			{/if}
		</span>
	{/if}
</span>

<style>
	/* a tip fades in over 100 ms (display toggles, so a hidden tip never adds to the width of what scrolls) */
	.ask-pill-tip {
		animation: ask-pill-tip-in 100ms ease-out;
	}

	@keyframes ask-pill-tip-in {
		from {
			opacity: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.ask-pill-tip {
			animation: none;
		}
	}
</style>
