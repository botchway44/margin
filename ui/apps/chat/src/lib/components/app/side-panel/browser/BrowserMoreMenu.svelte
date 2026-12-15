<script lang="ts">
	/**
	 * The live browser's More menu: Bookmarks, Downloads, Hidden browser, and whatever a narrow panel moved out of the bar (Forward, the sign-ins). It FLOATS over the page under the bar (own shadow, nothing moves): the live page is a native view above everything in the chat page, so while the menu is open the page is shown as a still picture (utils/menu-still.ts). One question at a time: the first view is a short list; Bookmarks
	 * opens its own list (with a way back), never both at once. Arrows walk the rows, Esc goes back, then closes (the button that opened it takes the focus back).
	 */
	import { ROUTES } from '#lib/constants/index.ts';
	import type { ChromeLayout } from '#lib/utils/browser-chrome-layout.ts';
	import { signedInSitesLabel } from '#lib/utils/browser-logins.ts';
	import { memoryLinks } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { roving } from '#lib/utils/roving-focus.ts';
	import { resolve } from '$app/paths';
	import ArrowClockwiseIcon from 'phosphor-svelte/lib/ArrowClockwiseIcon';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import ArrowRightIcon from 'phosphor-svelte/lib/ArrowRightIcon';
	import BookmarkSimpleIcon from 'phosphor-svelte/lib/BookmarkSimpleIcon';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
	import DownloadSimpleIcon from 'phosphor-svelte/lib/DownloadSimpleIcon';
	import EyeSlashIcon from 'phosphor-svelte/lib/EyeSlashIcon';
	import KeyIcon from 'phosphor-svelte/lib/KeyIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { onMount, tick } from 'svelte';

	export interface BrowserBookmark {
		title: string;
		url: string;
	}

	interface Props {
		layout: ChromeLayout;
		canForward: boolean;
		signedIn: number;
		bookmarks: BrowserBookmark[];
		/** the chat whose downloads folder the Downloads row opens (none: the row is off) */
		chatId: string | null;
		onforward: () => void;
		/** show the hidden browser (the one scheduled jobs use) in this tab's place */
		onhidden: () => void;
		onreload: () => void;
		onopen: (url: string) => void;
		onremove: (url: string) => void;
		/** close the menu (the opener takes the focus back) */
		onclose: () => void;
	}

	let { bookmarks, canForward, chatId, layout, onclose, onforward, onhidden, onopen, onreload, onremove, signedIn }: Props = $props();
	let view = $state<'root' | 'bookmarks'>('root');
	let root = $state<HTMLElement>();

	const ROW = 'flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-body-sm outline-none hover:bg-(--ask-pill-hover) focus-visible:bg-(--ask-pill-hover) disabled:pointer-events-none disabled:opacity-40 max-lg:min-h-11';

	const focusFirst = () => void tick().then(() => (root?.querySelector<HTMLElement>('[data-testid="bookmark"] [data-roving]') ?? root?.querySelector<HTMLElement>('[data-roving]:not(:disabled)'))?.focus());

	onMount(focusFirst);

	function show(next: 'root' | 'bookmarks') {
		view = next;
		focusFirst();
	}

	// Esc: the bookmarks list goes back to the menu, the menu closes
	function keydown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;

		event.preventDefault();
		event.stopPropagation();

		if (view === 'bookmarks') show('root');
		else onclose();
	}

	/** Delete on a bookmark removes it (the x is for the pointer) */
	function bookmarkKey(event: KeyboardEvent, url: string) {
		if (event.key !== 'Delete' && event.key !== 'Backspace') return;

		event.preventDefault();
		onremove(url);
		focusFirst();
	}

	const choose = (act: () => void) => () => {
		act();
		onclose();
	};
</script>

<div bind:this={root} use:roving={{ orientation: 'vertical' }} aria-label={view === 'root' ? 'More' : 'Bookmarks'} class="absolute top-full right-2 z-30 mt-1 flex max-h-72 w-64 max-w-[calc(100%-1rem)] flex-col overflow-y-auto rounded-xl border border-(--ask-pill-edge) bg-(--ask-pill-bg) p-1 text-(--ask-pill-fg) shadow-(--elevation-raised)" data-testid="live-more-menu" onkeydown={keydown} role="menu" tabindex="-1">
	{#if view === 'root'}
		{#if layout.forwardInMore}
			<button class={ROW} data-roving data-testid="live-more-forward" disabled={!canForward} onclick={choose(onforward)} role="menuitem" type="button"><ArrowRightIcon aria-hidden="true" class="shrink-0 text-(--ask-pill-muted)" size={16} />Forward</button>
		{/if}

		{#if layout.reloadInMore}
			<button class={ROW} data-roving data-testid="live-more-reload" onclick={choose(onreload)} role="menuitem" type="button"><ArrowClockwiseIcon aria-hidden="true" class="shrink-0 text-(--ask-pill-muted)" size={16} />Reload</button>
		{/if}

		<button class={ROW} data-roving data-testid="live-more-bookmarks" onclick={() => show('bookmarks')} role="menuitem" type="button"><BookmarkSimpleIcon aria-hidden="true" class="shrink-0 text-(--ask-pill-muted)" size={16} />Bookmarks<CaretRightIcon aria-hidden="true" class="ml-auto shrink-0 text-(--ask-pill-muted)" size={12} /></button>

		<button class={ROW} data-roving data-testid="live-more-downloads" disabled={!chatId} onclick={choose(() => chatId && void goto(memoryLinks.files(chatId)))} role="menuitem" type="button"><DownloadSimpleIcon aria-hidden="true" class="shrink-0 text-(--ask-pill-muted)" size={16} />Downloads</button>

		<button class={ROW} data-roving data-testid="live-more-hidden" onclick={choose(onhidden)} role="menuitem" title="The hidden browser is the one scheduled jobs use" type="button"><EyeSlashIcon aria-hidden="true" class="shrink-0 text-(--ask-pill-muted)" size={16} />Hidden browser</button>

		<button class={ROW} data-roving data-testid="live-more-signins" onclick={choose(() => void goto(resolve(ROUTES.SIGNINS)))} role="menuitem" type="button"><KeyIcon aria-hidden="true" class="shrink-0 text-(--ask-pill-muted)" size={16} />{signedInSitesLabel(signedIn)}</button>
	{:else}
		<button class={ROW} data-roving data-testid="live-bookmarks-back" onclick={() => show('root')} role="menuitem" type="button"><ArrowLeftIcon aria-hidden="true" class="shrink-0 text-(--ask-pill-muted)" size={16} />Bookmarks</button>

		{#each bookmarks as b (b.url)}
			<div class="flex items-center rounded-md hover:bg-(--ask-pill-hover)" data-testid="bookmark" onkeydown={(event) => bookmarkKey(event, b.url)} role="presentation">
				<button class="{ROW} min-w-0 flex-1 hover:bg-transparent" data-roving onclick={choose(() => onopen(b.url))} role="menuitem" title={b.url} type="button"><span class="min-w-0 truncate">{b.title}</span></button>

				<button aria-label="Remove the bookmark {b.title}" class="grid size-9 shrink-0 place-items-center rounded-md text-(--ask-pill-muted) hover:text-(--ask-pill-fg) max-lg:size-11" onclick={() => onremove(b.url)} tabindex="-1" type="button"><XIcon size={12} /></button>
			</div>
		{:else}
			<p class="px-2.5 py-2 text-caption text-(--ask-pill-muted)" data-testid="live-bookmarks-empty">No bookmarks yet. Press the star in the address box to keep a page here.</p>
		{/each}
	{/if}
</div>
