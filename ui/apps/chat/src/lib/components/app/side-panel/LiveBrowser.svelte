<script lang="ts">
	/**
	 * The agent's browser, live in the side panel: a real Chromium page (the desktop app's own engine, as in Chrome
	 * and Edge) placed over this area, so you scroll, click, type and sign in as in any browser, and the agent can
	 * use the same tab. The page follows this area as the panel is resized; it goes back to its window when the panel
	 * closes or switches tabs.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import CountBadge from '#lib/components/app/badges/CountBadge.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { appStorage } from '#lib/services/app-storage.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { annotateStore } from '#lib/stores/annotate.svelte.ts';
	import { conversationsStore } from '#lib/stores/index.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { browserSurface, readCapture } from '#lib/utils/annotate/browser-surface.ts';
	import { parseLogins, signedInSitesLabel } from '#lib/utils/browser-logins.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import ArrowClockwiseIcon from 'phosphor-svelte/lib/ArrowClockwiseIcon';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import ArrowRightIcon from 'phosphor-svelte/lib/ArrowRightIcon';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import KeyIcon from 'phosphor-svelte/lib/KeyIcon';
	import LockKeyIcon from 'phosphor-svelte/lib/LockKeyIcon';
	import PencilSimpleLineIcon from 'phosphor-svelte/lib/PencilSimpleLineIcon';
	import StarIcon from 'phosphor-svelte/lib/StarIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { onDestroy, onMount } from 'svelte';

	interface Tab {
		tab: number;
		url: string;
		title: string;
	}

	interface Bookmark {
		title: string;
		url: string;
	}

	const BOOKMARKS_KEY = 'Margin.bookmarks';
	const bridge = typeof window !== 'undefined' ? window.desktop?.browser : undefined;

	let area: HTMLDivElement | undefined = $state();
	let tabs = $state<Tab[]>([]);
	let active = $state<number | null>(null);
	let canBack = $state(false);
	let canForward = $state(false);
	let address = $state('');
	let editing = $state(false);
	let note = $state('');
	/** Mark up could not start because of what the page is (a password box): a calm line, not an error */
	let markNotice = $state('');
	let marking = $state(false);
	let bookmarks = $state<Bookmark[]>(readBookmarks());
	let signedIn = $state(0);
	let timer: ReturnType<typeof setInterval> | undefined;
	let signInTimer: ReturnType<typeof setInterval> | undefined;

	function readBookmarks(): Bookmark[] {
		try {
			const value: unknown = JSON.parse(appStorage.getItem(BOOKMARKS_KEY) ?? '[]');

			return Array.isArray(value) ? value.flatMap((b) => (typeof b === 'object' && b !== null && 'url' in b && typeof b.url === 'string' ? [{ title: 'title' in b && typeof b.title === 'string' ? b.title : b.url, url: b.url }] : [])) : [];
		} catch {
			return [];
		}
	}

	function saveBookmarks(next: Bookmark[]) {
		bookmarks = next;
		appStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next));
	}

	async function call(action: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
		if (!bridge) return { error: 'This works in the desktop app.', ok: false };

		try {
			// the chat this panel belongs to: a download from the person's own tab here is that chat's (desktop/browser/downloads.js)
			const chat = conversationsStore.activeConversation?.id;

			return await bridge.run(action, chat ? { ...args, chat } : args);
		} catch (error) {
			const text = describeError(error);

			return { error: /No handler/i.test(text) ? 'Quit the desktop app (Cmd+Q) and open it again to use this.' : text, ok: false };
		}
	}

	/** Put the live page exactly over the area below the toolbar. */
	let last = '';
	let frame = 0;

	/** Put the live page exactly over the area below the toolbar: only the part of it that is on screen. */
	function place(force = false) {
		if (!area || sidePanel.covered > 0 || overlayOpen) return;

		const r = area.getBoundingClientRect();
		const top = Math.max(r.top, 0);
		const bottom = Math.min(r.bottom, window.innerHeight);
		const box = { height: Math.max(0, Math.round(bottom - top)), width: Math.round(r.width), x: Math.round(r.left), y: Math.round(top) };
		const key = JSON.stringify(box);

		if (!force && key === last) return;

		last = key;
		void call('dock', box);
	}

	/** While docked, follow the area on every frame: a scroll, a resize or anything moving the panel moves the page too. */
	function follow() {
		place();
		frame = requestAnimationFrame(follow);
	}

	async function refresh() {
		const reply = await call('tabs');

		if (reply.ok !== true) return void (note = String(reply.error ?? ''));

		tabs = Array.isArray(reply.tabs) ? reply.tabs.flatMap((t) => (typeof t === 'object' && t !== null && 'tab' in t ? [{ tab: Number(t.tab), title: 'title' in t ? String(t.title) : '', url: 'url' in t ? String(t.url) : '' }] : [])) : [];
		active = typeof reply.active === 'number' ? reply.active : null;
		canBack = reply.canGoBack === true;
		canForward = reply.canGoForward === true;
		const current = tabs.find((t) => t.tab === active);

		if (!editing) address = current?.url ?? '';
	}

	/** How many sites are signed in (the number beside the link to the sign-ins page); read now and then, not every refresh. */
	async function countSignIns() {
		const reply = await call('logins');

		if (reply.ok === true) signedIn = parseLogins(reply).length;
	}

	async function go(url: string) {
		const clean = url.trim();

		if (!clean) return;

		editing = false;
		const full = /^[a-z]+:\/\//i.test(clean) ? clean : /\s/.test(clean) || !clean.includes('.') ? `https://www.google.com/search?q=${encodeURIComponent(clean)}` : `https://${clean}`;
		const reply = await call('go', { url: full });

		note = reply.ok === true ? '' : `It did not open: ${String(reply.error ?? 'no reason was given')}`;
		await refresh();
		place(true);
		void countSignIns();
	}

	/** Mark up: freeze the page into a picture (the desktop app refuses on a page with a password box), hide the live view under the layer, open the layer. */
	async function markUp(fullPage: boolean) {
		const tab = active;

		if (tab === null || marking) return;

		marking = true;
		markNotice = '';
		note = '';

		try {
			const picture = readCapture(await call('markupCapture', { fullPage, tab }));

			if (picture.kind === 'password') {
				markNotice = 'This page has a password box, so nothing was captured: no picture and no words from it.';

				return;
			}

			if (picture.kind === 'error') {
				note = `Mark up did not start: ${picture.message}`;

				return;
			}

			// the layer covers the whole window; whichever way it closes, the live page comes back (hidden, never moved, never reloaded)
			annotateStore.open(browserSurface(picture, tab, { run: call }, () => void call('markupRelease').then(() => place(true))));
		} finally {
			marking = false;
		}
	}

	const current = $derived(tabs.find((t) => t.tab === active));
	const canMark = $derived(Boolean(current?.url) && current?.url !== 'about:blank' && !marking);
	const isBookmarked = $derived(current ? bookmarks.some((b) => b.url === current.url) : false);

	/** Any dialog or error box open in the chat page: the live page (a native layer above everything) steps aside. */
	let overlayOpen = false;

	function watchOverlays(): MutationObserver {
		const check = () => {
			// the Mark up layer is a dialog too, but the page is hidden under it in place (not moved): it must not step aside
			const open = Boolean(document.querySelector('[role="dialog"]:not([data-testid="markup"]), [role="alertdialog"]'));

			if (open === overlayOpen) return;

			overlayOpen = open;

			if (open) {
				last = '';
				void call('undock');
			} else place(true);
		};
		const observer = new MutationObserver(check);

		observer.observe(document.body, { childList: true, subtree: true });

		return observer;
	}

	let overlays: MutationObserver | undefined;

	onMount(() => {
		overlays = watchOverlays();
		void call('markupRelease'); // a page that was reloaded while a picture was being marked must not stay hidden
		void refresh().then(() => place(true));
		timer = setInterval(() => void refresh(), 1500);
		void countSignIns();
		signInTimer = setInterval(() => void countSignIns(), 20000);
		frame = requestAnimationFrame(follow);
	});

	// the panel's width changes by dragging: follow it; a dialog over the window: step aside until it closes
	$effect(() => {
		void sidePanel.width;

		if (sidePanel.covered > 0) {
			// a dialog, or the divider being dragged: the page (a native view above the whole chat page) steps aside, once
			if (last !== '') {
				last = '';
				void call('undock');
			}
		} else place(true);
	});

	onDestroy(() => {
		clearInterval(timer);
		clearInterval(signInTimer);
		cancelAnimationFrame(frame);
		overlays?.disconnect();
		void call('undock');
	});
</script>

<div class="flex h-full min-h-0 flex-col" data-testid="live-browser">
	<div class="space-y-1.5 border-b border-border px-2 py-1.5">
		<div class="flex items-center gap-1">
			<Button aria-label="Back" disabled={!canBack} onclick={() => call('nav', { to: 'back' }).then(refresh)} size="sm" variant="ghost"><ArrowLeftIcon size={16} /></Button>

			<Button aria-label="Forward" disabled={!canForward} onclick={() => call('nav', { to: 'forward' }).then(refresh)} size="sm" variant="ghost"><ArrowRightIcon size={16} /></Button>

			<Button aria-label="Reload" onclick={() => call('nav', { to: 'reload' })} size="sm" variant="ghost"><ArrowClockwiseIcon size={16} /></Button>

			<form class="min-w-0 flex-1" onsubmit={(event) => { event.preventDefault(); void go(address); }}>
				<label class="flex items-center gap-2 rounded-lg bg-muted px-2.5 py-1.5">
					<GlobeIcon class="shrink-0 text-muted-foreground" size={14} />

					<input bind:value={address} class="min-w-0 flex-1 border-0 bg-transparent p-0 text-body-sm shadow-none ring-0 outline-none focus:ring-0" data-testid="live-address" onblur={() => (editing = false)} onfocus={() => (editing = true)} placeholder="Search or type an address" />
				</label>
			</form>

			<Button aria-label={isBookmarked ? 'Remove the bookmark' : 'Bookmark this page'} disabled={!current} onclick={() => current && (isBookmarked ? saveBookmarks(bookmarks.filter((b) => b.url !== current.url)) : saveBookmarks([...bookmarks, { title: current.title || current.url, url: current.url }]))} size="sm" variant="ghost">
				<StarIcon size={16} weight={isBookmarked ? 'fill' : 'regular'} />
			</Button>
		</div>

		<div class="flex flex-wrap items-center justify-end gap-x-1 gap-y-1">
			<Button class="max-lg:min-h-11" data-testid="markup-browser" disabled={!canMark} onclick={() => markUp(false)} size="sm" variant="ghost"><PencilSimpleLineIcon size={16} />Mark up</Button>

			<Button class="max-lg:min-h-11" data-testid="markup-browser-whole" disabled={!canMark} onclick={() => markUp(true)} size="sm" variant="ghost">Mark up whole page</Button>

			<span class="min-w-0 flex-1"></span>

			<a aria-label={signedInSitesLabel(signedIn)} class="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-0.5 text-caption text-muted-foreground hover:bg-muted hover:text-foreground max-lg:min-h-11" data-testid="signins-link" href={resolve(ROUTES.SIGNINS)} onclick={(event) => { event.preventDefault(); void goto(resolve(ROUTES.SIGNINS)); }}>
				<KeyIcon size={14} />

				<span class="min-w-0 truncate">Signed-in sites</span>

				{#if signedIn > 0}<CountBadge count={signedIn} data-testid="signins-count" label="{signedIn} signed-in sites" tone="quiet" />{/if}
			</a>
		</div>

		{#if tabs.length > 1 || bookmarks.length}
			<div class="flex flex-wrap items-center gap-1">
				{#each tabs as t (t.tab)}
					<span class="flex max-w-44 items-center rounded-md text-caption {t.tab === active ? 'bg-muted text-foreground' : 'text-muted-foreground'}">
						<button class="min-w-0 truncate py-0.5 pl-2 pr-1" onclick={() => call('show-tab', { tab: t.tab }).then(refresh)} title={t.url} type="button">{t.title || t.url || 'New tab'}</button>

						<button aria-label="Close the tab {t.title}" class="pr-1.5 hover:text-foreground" onclick={() => call('close', { tab: t.tab }).then(refresh)} type="button"><XIcon size={11} /></button>
					</span>
				{/each}

				{#if tabs.length > 1 && bookmarks.length}<span class="mx-1 h-3 w-px bg-border"></span>{/if}

				{#each bookmarks as b (b.url)}
					<button class="max-w-36 truncate rounded-full bg-muted px-2 py-0.5 text-caption hover:text-foreground" data-testid="bookmark" onclick={() => go(b.url)} title={b.url} type="button">{b.title}</button>
				{/each}
			</div>
		{/if}

		{#if note}<p class="px-1 text-caption text-destructive">{note}</p>{/if}

		{#if markNotice}
			<p class="flex items-start gap-1.5 px-1 text-caption text-muted-foreground" data-testid="markup-password-notice" role="status"><LockKeyIcon class="mt-0.5 shrink-0" size={14} />{markNotice}</p>
		{/if}
	</div>
	<!-- the live page is placed over this area by the desktop app -->
	<div bind:this={area} class="relative min-h-0 flex-1" data-testid="live-area">
		{#if tabs.length === 0}
			<div class="flex h-full items-center justify-center p-6 text-center text-body-sm text-muted-foreground">Type an address above, or pick a bookmark. I can use this same page when you ask me to.</div>
		{/if}
	</div>
</div>
