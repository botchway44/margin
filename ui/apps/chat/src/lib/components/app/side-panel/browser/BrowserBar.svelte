<script lang="ts">
	/**
	 * Row 2 of the live browser's bar (one 44 px row under 1024 px): Back, Forward, Reload; the address box with the bookmark star inside it; then the ask button (the pick tool), the
	 * sign-ins key with its count, and More. The two groups are `toolbar`s with one tab stop each, and the address box is a stop of its own. In a narrow panel Forward, then the key,
	 * move into More (`layout`). Every button has a name and a tip; touch widths get 44 px targets.
	 */
	import CountBadge from '#lib/components/app/badges/CountBadge.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import type { ChromeLayout } from '#lib/utils/browser-chrome-layout.ts';
	import { signedInSitesLabel } from '#lib/utils/browser-logins.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { roving } from '#lib/utils/roving-focus.ts';
	import { resolve } from '$app/paths';
	import ArrowClockwiseIcon from 'phosphor-svelte/lib/ArrowClockwiseIcon';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import ArrowRightIcon from 'phosphor-svelte/lib/ArrowRightIcon';
	import CursorIcon from 'phosphor-svelte/lib/CursorIcon';
	import DotsThreeVerticalIcon from 'phosphor-svelte/lib/DotsThreeVerticalIcon';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import KeyIcon from 'phosphor-svelte/lib/KeyIcon';
	import RowsIcon from 'phosphor-svelte/lib/RowsIcon';
	import StarIcon from 'phosphor-svelte/lib/StarIcon';

	interface Props {
		layout: ChromeLayout;
		canBack: boolean;
		canForward: boolean;
		address: string;
		editing: boolean;
		/** a page is open (the star has something to save) */
		hasPage: boolean;
		bookmarked: boolean;
		signedIn: number;
		tabCount: number;
		/** the ask toolbar is open (the arrow button is pressed) */
		askOn: boolean;
		askDisabled: boolean;
		moreOpen: boolean;
		tabsOpen: boolean;
		onback: () => void;
		onforward: () => void;
		onreload: () => void;
		onsubmit: (address: string) => void;
		onstar: () => void;
		onask: () => void;
		onmore: () => void;
		ontabs: () => void;
		askButton?: HTMLElement | null;
		addressInput?: HTMLInputElement | null;
		moreButton?: HTMLElement | null;
		tabsButton?: HTMLElement | null;
	}

	let {
		address = $bindable(),
		addressInput = $bindable(null),
		askButton = $bindable(null),
		askDisabled,
		askOn,
		bookmarked,
		canBack,
		canForward,
		editing = $bindable(),
		hasPage,
		layout,
		moreButton = $bindable(null),
		moreOpen,
		onask,
		onback,
		onforward,
		onmore,
		onreload,
		onstar,
		onsubmit,
		ontabs,
		signedIn,
		tabCount,
		tabsButton = $bindable(null),
		tabsOpen
	}: Props = $props();

	const BTN = 'inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 size-8 max-lg:size-11';
	/**
	 * The arrow button is always the same dark rounded square with the blue arrow (the toolbar's own colours, the same in light and dark themes); pressed and hovered are a slightly lighter dark, OPAQUE (the pill's own hover/active tokens are white at ~10-16% alpha, which over the light page paint pale).
	 * It has its OWN hover colours: sharing BTN's `hover:bg-muted` painted it pale (light grey-blue) while the pointer was still on it after a click.
	 */
	const ASK = 'inline-flex shrink-0 items-center justify-center rounded-lg border border-(--ask-pill-edge) text-sky-400 outline-none hover:bg-[color-mix(in_srgb,var(--ask-pill-bg)_85%,white)] hover:text-sky-300 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 size-8 max-lg:size-11';
	const keyLabel = $derived(signedInSitesLabel(signedIn));
</script>

<div class="flex items-center gap-1 px-2 {layout.compact ? 'h-13 py-1' : 'h-9 py-0.5'}" data-testid="live-nav-row">
	<div use:roving aria-label="Navigation" class="flex shrink-0 items-center gap-0.5" role="toolbar">
		{#if layout.compact}
			<button bind:this={tabsButton} aria-expanded={tabsOpen} aria-haspopup="menu" aria-label="Tabs, {tabCount} open" class="{BTN} w-auto min-w-11 gap-1 px-2 text-caption font-medium tabular-nums {tabsOpen ? 'bg-muted text-foreground' : ''}" data-roving data-testid="live-tabs-button" onclick={ontabs} title="Tabs" type="button"><RowsIcon aria-hidden="true" size={16} />{tabCount}</button>
		{/if}

		<button aria-label="Back" class={BTN} data-roving data-testid="live-back" disabled={!canBack} onclick={onback} title="Back" type="button"><ArrowLeftIcon size={16} /></button>

		{#if !layout.forwardInMore}
			<button aria-label="Forward" class={BTN} data-roving data-testid="live-forward" disabled={!canForward} onclick={onforward} title="Forward" type="button"><ArrowRightIcon size={16} /></button>
		{/if}

		{#if !layout.reloadInMore}
			<button aria-label="Reload" class={BTN} data-roving data-testid="live-reload" onclick={onreload} title="Reload" type="button"><ArrowClockwiseIcon size={16} /></button>
		{/if}
	</div>

	<div class="flex h-8 min-w-26 flex-1 items-center gap-1 rounded-lg bg-muted pr-0.5 pl-2.5 max-lg:h-11" data-testid="live-address-box">
		<GlobeIcon aria-hidden="true" class="shrink-0 text-muted-foreground" size={14} />

		<form class="min-w-0 flex-1" onsubmit={(event) => { event.preventDefault(); onsubmit(address); }}>
			<input bind:this={addressInput} bind:value={address} aria-label="Address" class="w-full min-w-0 border-0 bg-transparent p-0 text-body-sm shadow-none ring-0 outline-none focus:ring-0" data-testid="live-address" onblur={() => (editing = false)} onfocus={() => (editing = true)} placeholder="Search or type an address" />
		</form>

		<button aria-label={bookmarked ? 'Remove the bookmark' : 'Bookmark this page'} aria-pressed={bookmarked} class="{BTN} size-7 max-lg:size-11" data-testid="live-bookmark" disabled={!hasPage} onclick={onstar} title={bookmarked ? 'Remove the bookmark' : 'Bookmark this page'} type="button">
			<StarIcon size={15} weight={bookmarked ? 'fill' : 'regular'} />
		</button>
	</div>

	<div use:roving aria-label="Page tools" class="flex shrink-0 items-center gap-0.5" role="toolbar">
		<button bind:this={askButton} aria-label="Ask about this page" aria-pressed={askOn} class="{ASK} {askOn ? 'bg-[color-mix(in_srgb,var(--ask-pill-bg)_75%,white)]' : 'bg-(--ask-pill-bg)'}" data-roving data-testid="ask-browser" disabled={askDisabled && !askOn} onclick={onask} title="Ask about this page" type="button"><CursorIcon aria-hidden="true" size={16} weight="fill" /></button>

		{#if !layout.keyInMore}
			<a aria-label={keyLabel} class="{BTN} w-auto min-w-8 gap-1 px-1.5 max-lg:min-w-11" data-roving data-testid="signins-link" href={resolve(ROUTES.SIGNINS)} onclick={(event) => { event.preventDefault(); void goto(resolve(ROUTES.SIGNINS)); }} title={keyLabel}>
				<KeyIcon aria-hidden="true" size={16} />{#if signedIn > 0}<CountBadge count={signedIn} data-testid="signins-count" label="{signedIn} signed-in sites" tone="quiet" />{/if}
			</a>
		{/if}

		<button bind:this={moreButton} aria-expanded={moreOpen} aria-haspopup="menu" aria-label="More" class="{BTN} {moreOpen ? 'bg-muted text-foreground' : ''}" data-roving data-testid="live-more" onclick={onmore} title="More" type="button"><DotsThreeVerticalIcon size={18} weight="bold" /></button>
	</div>
</div>
