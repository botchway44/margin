<script lang="ts">
	/**
	 * The agent's browser, live in the side panel: a real Chromium page (the desktop app's own engine, as in Chrome
	 * and Edge) placed over this area, so you scroll, click, type and sign in as in any browser, and the agent can
	 * use the same tab. The page follows this area as the panel is resized; it goes back to its window when the panel
	 * closes or switches tabs.
	 */
	import AskBrowserFrozen from '#lib/components/app/ask/AskBrowserFrozen.svelte';
	import AskPickBar from '#lib/components/app/ask/AskPickBar.svelte';
	import AskPill from '#lib/components/app/ask/AskPill.svelte';
	import BrowserBar from '#lib/components/app/side-panel/browser/BrowserBar.svelte';
	import BrowserMoreMenu from '#lib/components/app/side-panel/browser/BrowserMoreMenu.svelte';
	import BrowserTabList from '#lib/components/app/side-panel/browser/BrowserTabList.svelte';
	import BrowserTabsRow, { type BrowserTab } from '#lib/components/app/side-panel/browser/BrowserTabsRow.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { appStorage } from '#lib/services/app-storage.ts';
	import { currentAskKey } from '#lib/services/ask.service.ts';
	import { addWholePage, commitPick } from '#lib/services/ask-pick.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import { conversationsStore } from '#lib/stores/index.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { type CapturedPage,readCapture } from '#lib/utils/annotate/browser-surface.ts';
	import type { InkTool } from '#lib/utils/ask/ink.svelte.ts';
	import { AskInk } from '#lib/utils/ask/ink.svelte.ts';
	import { PICK_COVERED_TEXT, PICK_ENDED_TEXT, PICK_PARTIAL_TEXT, PICK_REFUSAL_TEXT, readPickEvent } from '#lib/utils/ask/pick.ts';
	import { WEB_REFUSAL_TEXT } from '#lib/utils/ask/web.ts';
	import { chromeLayout } from '#lib/utils/browser-chrome-layout.ts';
	import { parseLogins } from '#lib/utils/browser-logins.ts';
	import { DividerFreeze, type FreezeShot, readFreezeShot } from '#lib/utils/divider-freeze.ts';
	import { memoryLinks } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import LockKeyIcon from 'phosphor-svelte/lib/LockKeyIcon';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';

	type Tab = BrowserTab;

	interface Bookmark {
		title: string;
		url: string;
	}

	const BOOKMARKS_KEY = 'Margin.bookmarks';
	const bridge = typeof window !== 'undefined' ? window.desktop?.browser : undefined;

	let area: HTMLDivElement | undefined = $state();
	/** everything above the page (the tabs row, the controls row, an open menu, notes): when its height changes the page moves with it */
	let chrome: HTMLDivElement | undefined = $state();
	/** the panel's width as measured on the bar: what fits in it, and what moves into More */
	let panelWidth = $state(0);
	/** under 1024 px: one 44 px row, and the tabs fold into one button */
	let compact = $state(false);
	const layout = $derived(chromeLayout(panelWidth, compact));
	let moreOpen = $state(false);
	let tabsOpen = $state(false);
	let addressInput = $state<HTMLInputElement | null>(null);
	let moreButton = $state<HTMLElement | null>(null);
	let tabsButton = $state<HTMLElement | null>(null);
	/** the ask toolbar is open (the arrow button is pressed) */
	let askOn = $state(false);
	let tabs = $state<Tab[]>([]);
	let active = $state<number | null>(null);
	let canBack = $state(false);
	let canForward = $state(false);
	let address = $state('');
	let editing = $state(false);
	let note = $state('');
	/** Ask could not start because of what the page is (a password box): a calm line, not an error */
	let markNotice = $state('');
	let marking = $state(false);
	/** why an Ask was not made, in one sentence (the page moved): beside the lock line, not a toast that goes away */
	let askNote = $state('');
	/** the page frozen into a picture (An area of the page, This whole page): the live view is hidden in place under it */
	/** the marks on the frozen page, kept here so an Undo after Done (or after leaving the tab) can bring the page and its marks back */
	const ink = new AskInk();
	let frozen = $state<{ picture: Extract<CapturedPage, { kind: 'picture' }>; tab: number; startOn: InkTool; full: boolean } | null>(null);
	let askButton = $state<HTMLElement | null>(null);
	let askStrip = $state<HTMLElement | null>(null);
	/** Pick sections: the layer is on the live page; `pending` is a pick waiting for its comment, `editing` a card whose comment a bubble opened */
	let picking = $state(false);
	let pending = $state<{ id: string; label: string; preview: string } | null>(null);
	let commenting = $state<string | null>(null);
	let typed = $state('');
	/** ids of the cards made by picks on this page (their marks follow the list) */
	let pickIds = $state<string[]>([]);
	let bookmarks = $state<Bookmark[]>(readBookmarks());
	let signedIn = $state(0);
	let timer: ReturnType<typeof setInterval> | undefined;
	let signInTimer: ReturnType<typeof setInterval> | undefined;
	let beat: ReturnType<typeof setInterval> | undefined;
	const HEARTBEAT_MS = 1000;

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

	let dockedChat: string | null | undefined;

	async function call(action: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
		if (!bridge) return { error: 'This works in the desktop app.', ok: false };

		try {
			// the chat this panel belongs to: a download from the person's own tab here is that chat's (desktop/browser/downloads.js)
			const now = conversationsStore.activeConversation?.id ?? null;
			// an undock says which chat's page it takes back: the chat this panel last placed a page for, not the chat on screen when it is sent (the panel of the chat just left
			// is closed after the switch): the desktop app ignores one that is not the open chat's
			const chat = action === 'undock' && dockedChat !== undefined ? dockedChat : now;

			if (action === 'dock') dockedChat = now;

			return await bridge.run(action, { ...args, chat });
		} catch (error) {
			const text = describeError(error);

			return { error: /No handler/i.test(text) ? 'Quit the desktop app (Cmd+Q) and open it again to use this.' : text, ok: false };
		}
	}

	let last = '';
	let frame = 0;

	/**
	 * Put the live page exactly over the area below the toolbar: only the part of it that is on screen. The message carries the
	 * size of the window's page (innerWidth/innerHeight) the rectangle was measured in, so the desktop app can tell a rectangle
	 * measured in another window size or zoom (stale) from a current one, and hides the page instead of showing it in the wrong place.
	 * `force` sends it even if it did not change: that is the heartbeat, and what answers "the window changed under you".
	 */
	function place(force = false): Promise<boolean> {
		if (!area || sidePanel.covered > 0 || stepped || overlayOpen) return Promise.resolve(false);

		const r = area.getBoundingClientRect();
		const top = Math.max(r.top, 0);
		const bottom = Math.min(r.bottom, window.innerHeight);
		const box = { height: Math.max(0, Math.round(bottom - top)), vh: window.innerHeight, vw: window.innerWidth, width: Math.round(r.width), x: Math.round(r.left), y: Math.round(top) };
		const key = JSON.stringify(box);

		if (!force && key === last) return Promise.resolve(true);

		last = key;

		// a refused or failed placement is tried again on the next change, never remembered as done
		return call('dock', box).then((reply) => {
			if (reply.ok !== true && last === key) last = '';

			return reply.ok === true;
		});
	}

	/** While docked, follow the area on every frame: a scroll, a resize or anything moving the panel moves the page too. */
	function follow() {
		void place();
		frame = requestAnimationFrame(follow);
	}

	/** Anything that can move the area without a frame of ours noticing it (a CSS transition ending, a scroll, the window or zoom changing): measure again now. */
	const NUDGE = ['resize', 'scroll', 'transitionend', 'animationend', 'visibilitychange', 'focus', 'pageshow'] as const;
	// after a long time hidden or minimized the rectangle is unchanged, so it would not be sent: these three SAY it again (the desktop app hides the page when it has not heard it for a few seconds)
	// a page that is leaving or hidden must not send a rectangle: it would arrive after the desktop app took the page back off (undock)
	const nudge = (event: Event) => document.visibilityState === 'visible' && void place(event.type === 'visibilitychange' || event.type === 'focus' || event.type === 'pageshow');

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
		void place(true);
		void countSignIns();
	}

	const LOCKED_TEXT = 'This page has a password box, so nothing was taken from it: no picture and no words.';

	/** The toolbar's Area, Pen, shapes and Text: freeze the page into a picture (the desktop app refuses on a page with a password box) and hide the live view in place. */
	async function freeze(fullPage: boolean, keepMarks = false, tool: InkTool = fullPage ? 'select' : 'area') {
		const tab = active;

		if (tab === null || marking) return;

		marking = true;
		markNotice = '';
		askNote = '';
		note = '';

		try {
			const picture = readCapture(await call('markupCapture', { fullPage, tab }));

			if (picture.kind === 'password') {
				markNotice = LOCKED_TEXT;

				return;
			}

			if (picture.kind === 'error') {
				note = `Ask did not start: ${picture.message}`;

				return;
			}

			if (!keepMarks) ink.reset();

			frozen = { full: fullPage, picture, startOn: tool, tab };
		} finally {
			marking = false;
		}
	}

	/** The same picture, byte for byte: the page has not changed since it was frozen. */
	async function samePicture(a: Blob, b: Blob): Promise<boolean> {
		if (a.size !== b.size) return false;

		const [x, y] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
		const u = new Uint8Array(x);
		const v = new Uint8Array(y);

		return u.every((byte, i) => byte === v[i]);
	}

	/**
	 * Done, Escape, or leaving the tab: the live page comes back (hidden in place, so never moved and never reloaded). Marks that were not added are dropped. After Done an Undo
	 * freezes the page again and puts them back, but only on the SAME page: the same tab and the same picture. After the page moved or the person went to another tab the marks
	 * go for good (`left`), with a line and no Undo, so they can never land on another page.
	 */
	function unfreeze(how: 'done' | 'left' = 'done') {
		if (!frozen) return;

		const was = frozen;

		if (how === 'done') {
			ink.dropForDone(async () => {
				if (active !== was.tab) {
					toast.info('That page is not on screen any more, so the marks could not come back.');
					ink.reset();

					return;
				}

				await freeze(was.full, true, was.startOn);

				if (!frozen) return;

				if (frozen.tab === was.tab && frozen.picture.url === was.picture.url && (await samePicture(frozen.picture.png, was.picture.png))) ink.undo();
				else {
					ink.reset();
					toast.info('The page changed, so the marks could not come back.');
				}
			});
		} else ink.discard();

		// the toolbar is the live page's again: Select in hand
		ink.tool = 'select';
		frozen = null;
		// Done with the toolbar still open: the live page is back and Select is in hand again
		void call('markupRelease').then(async () => {
			await place(true);

			if (how === 'done' && askOn && !picking && !frozen) await askTool('select');
		});
	}

	/** Pick sections: the layer goes on the page (never on a password page); events come back one at a time from the desktop app. */
	async function startPicking() {
		markNotice = '';
		askNote = '';
		note = '';
		const reply = await call('pickStart');

		if (reply.ok !== true) {
			const reason = typeof reply.reason === 'string' ? reply.reason : 'failed';

			if (reason === 'password') markNotice = LOCKED_TEXT;
			else askNote = reason === 'address' || reason === 'changed' || reason === 'empty' ? PICK_REFUSAL_TEXT[reason] : typeof reply.error === 'string' && /^unknown action/i.test(reply.error) ? 'This needs the newer Margin app. Quit Margin, open it again, and try once more.' : PICK_REFUSAL_TEXT.failed;

			return;
		}

		picking = true;
		pending = null;
		commenting = null;
		typed = '';
		void pickLoop();
	}

	function endPicking(line = '', keepToolbar = false) {
		picking = false;

		// the page's own Escape, a password page, a moved page: picking is over, so the toolbar goes too (Select would be in hand with nothing to select)
		if (!keepToolbar) askOn = false;

		pending = null;
		commenting = null;
		typed = '';

		if (line) askNote = line;
	}

	async function stopPicking(keepToolbar = false) {
		if (!picking) return;

		endPicking('', keepToolbar);
		await call('pickStop');
		void place(true);
	}

	async function pickLoop() {
		while (picking) {
			const raw = await call('pickNext');

			if (!picking) return;

			if (raw.ok === false && typeof raw.error === 'string') return endPicking(PICK_REFUSAL_TEXT.failed);

			const ev = readPickEvent(raw);

			if (ev.type === 'pending') {
				pending = { id: ev.id, label: ev.count > 1 ? `${ev.count} blocks` : ev.kind, preview: ev.preview };

				if (ev.partial) askNote = PICK_PARTIAL_TEXT;

				commenting = null;
				typed = '';
			} else if (ev.type === 'drop') {
				if (pending?.id === ev.id) pending = null;
			} else if (ev.type === 'bubble') {
				const card = askStore.items(currentAskKey()).find((i) => i.id === ev.id);

				if (card) {
					pending = null;
					commenting = card.id;
					typed = card.comment;
				} else if (pending?.id === ev.id) commenting = null;
			} else if (ev.type === 'changed') askStore.markStale(ev.id);
			else if (ev.type === 'note') askNote = ev.note === 'unseen' ? PICK_REFUSAL_TEXT.unseen : ev.note === 'changing' ? PICK_REFUSAL_TEXT.changing : PICK_COVERED_TEXT;
			else if (ev.type === 'password') {
				endPicking();
				markNotice = LOCKED_TEXT;

				return;
			} else if (ev.type === 'exit') return endPicking();
			else if (ev.type === 'ended') return endPicking(PICK_ENDED_TEXT[ev.why]);
			else await new Promise((r) => setTimeout(r, 30));
		}
	}

	/** Enter in the bar: a pending pick becomes a card with this comment (may be empty); an edit just closes. */
	async function submitPick() {
		if (pending) {
			const id = pending.id;
			const outcome = await commitPick({ run: call }, id, typed);

			if (outcome === 'added') {
				pickIds = [...pickIds, id];
				pending = null;
				typed = '';
			} else if (outcome === 'password') {
				endPicking();
				markNotice = LOCKED_TEXT;
			} else if (outcome === 'changed') endPicking(PICK_REFUSAL_TEXT.changed);

			return;
		}

		commenting = null;
		typed = '';
	}

	function typeInBar(value: string) {
		typed = value;

		if (commenting) askStore.setComment(currentAskKey(), commenting, value);
	}

	async function cancelPick() {
		if (pending) {
			const id = pending.id;

			pending = null;
			typed = '';
			await call('pickDrop', { id });
		} else {
			commenting = null;
			typed = '';
		}
	}

	// the marks follow the cards: numbers by their place in the list, the lit one by the pointer on its card
	$effect(() => {
		if (!picking) return;

		const marks = askStore.items(currentAskKey()).flatMap((item, i) => (pickIds.includes(item.id) ? [{ id: item.id, n: i + 1 }] : []));

		void call('pickMarks', { hot: askStore.hovered, marks });
	});

	// the person went to another tab or moved away from this panel: picking ends
	$effect(() => {
		if (picking && active !== null && pickTab !== null && active !== pickTab) void stopPicking();
	});

	let pickTab: number | null = null;

	/** The arrow button: the toolbar opens with Select in hand (pick mode on the live page), or closes and ends picking. */
	async function toggleAsk() {
		if (askOn) return void closeAsk();

		closeMenus();
		askOn = true;
		pickTab = active;
		await startPicking();

		// the page refused (a password box, a blank address): the line says why, and the toolbar does not stay open with nothing to pick
		if (!picking) {
			askOn = false;

			return;
		}

		await tick();
		askStrip?.querySelector<HTMLElement>('[data-testid="ask-tool-select"]')?.focus();
	}

	/** The toolbar's X, or Escape: picking ends, and the focus goes back to the arrow button. */
	async function closeAsk() {
		askOn = false;
		await stopPicking(true);
		askButton?.focus();
	}

	/** The toolbar's tools: Select picks on the live page; Area, Pen, shapes and Text freeze the page into a picture and go on there. */
	async function askTool(tool: InkTool) {
		if (tool === 'select') {
			if (!picking) {
				pickTab = active;
				await startPicking();
			}

			return;
		}

		await stopPicking(true);
		await freeze(false, false, tool);
	}

	function askKeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;

		event.preventDefault();
		void closeAsk();
	}

	/** Add to chat with nothing picked: the page's visible words as a text card, never a picture. */
	async function askWholePage() {
		markNotice = '';
		askNote = '';
		note = '';

		const outcome = await addWholePage({ run: call });

		if (outcome === 'password') markNotice = LOCKED_TEXT;

		if (outcome === 'changed') askNote = WEB_REFUSAL_TEXT.changed;
	}

	const current = $derived(tabs.find((t) => t.tab === active));
	/** a page is open that can be asked about (not a blank tab, not mid-capture, not frozen) */
	const askReady = $derived(Boolean(current?.url) && current?.url !== 'about:blank' && !marking && frozen === null);
	const isBookmarked = $derived(current ? bookmarks.some((b) => b.url === current.url) : false);

	function toggleBookmark() {
		if (!current) return;

		const url = current.url;

		saveBookmarks(isBookmarked ? bookmarks.filter((b) => b.url !== url) : [...bookmarks, { title: current.title || url, url }]);
	}

	function closeMenus() {
		moreOpen = false;
		tabsOpen = false;
	}

	function toggleMore() {
		tabsOpen = false;
		moreOpen = !moreOpen;
	}

	function toggleTabs() {
		moreOpen = false;
		tabsOpen = !tabsOpen;
	}

	/** The +: a blank tab opens and the address box is ready to type in. */
	async function newTab() {
		closeMenus();
		await call('open', { url: 'about:blank' });
		await refresh();
		void place(true);
		await tick();
		addressInput?.focus();
		addressInput?.select();
	}

	const showTab = (tab: number) => call('show-tab', { tab }).then(refresh);
	const closeTab = (tab: number) => call('close', { tab }).then(refresh);

	/** Any dialog or error box open in the chat page: the live page (a native layer above everything) steps aside. */
	let overlayOpen = false;

	function watchOverlays(): MutationObserver {
		const check = () => {
			// the Mark up layer (still used by pictures and PDFs) is a dialog too, but the page is hidden under it in place (not moved): it must not step aside
			const open = Boolean(document.querySelector('[role="dialog"]:not([data-testid="markup"]), [role="alertdialog"]'));

			if (open === overlayOpen) return;

			overlayOpen = open;

			if (open) {
				last = '';
				void call('undock', { keepPick: true });
			} else void place(true);
		};
		const observer = new MutationObserver(check);

		observer.observe(document.body, { childList: true, subtree: true });

		return observer;
	}

	let overlays: MutationObserver | undefined;
	let resizes: ResizeObserver | undefined;

	onMount(() => {
		overlays = watchOverlays();
		void call('markupRelease'); // a page that was reloaded while a picture was frozen must not stay hidden
		void refresh().then(() => place(true));
		timer = setInterval(() => void refresh(), 1500);
		void countSignIns();
		signInTimer = setInterval(() => void countSignIns(), 20000);
		frame = requestAnimationFrame(follow);
		for (const name of NUDGE) window.addEventListener(name, nudge, { capture: true, passive: true });
		window.visualViewport?.addEventListener('resize', nudge);
		// the heartbeat: the desktop app hides the page when it has not heard the rectangle for a few seconds, so the rectangle is said again every second (a timer, not a frame: frames stop in a window that is not shown)
		beat = setInterval(() => place(true), HEARTBEAT_MS);
		// the chrome grows or shrinks (a note, an open menu, a wrapped row) or the area itself resizes: place the page before the next paint, not on a later frame
		resizes = new ResizeObserver(() => void place());

		if (chrome) resizes.observe(chrome);

		if (area) resizes.observe(area);
	});

	// under 1024 px the bar is one 44 px row (the same breakpoint as the 44 px buttons)
	$effect(() => {
		const query = window.matchMedia('(max-width: 1023.98px)');
		const set = () => (compact = query.matches);

		set();
		query.addEventListener('change', set);

		return () => query.removeEventListener('change', set);
	});

	// the tab list belongs to the compact bar: it closes when the bar grows back to two rows
	$effect(() => {
		if (!layout.compact) tabsOpen = false;
	});

	// the panel's width changes by dragging: follow it; a dialog over the window: step aside until it closes
	$effect(() => {
		void sidePanel.width;

		if (sidePanel.covered > 0 || stepped) {
			// a dialog, or the divider being dragged (after its picture was taken): the page (a native view above the whole chat page) steps aside, once
			if (last !== '') {
				last = '';
				void call('undock', { keepPick: true });
			}
		} else void place(true);
	});

	// the divider: a picture of the page stays in its place while it is dragged (C-384, desktop `freezeFrame`)
	/** the page is off the screen for the length of a divider drag */
	let stepped = $state(false);
	/** the picture of the page shown while it is aside */
	let pic = $state<FreezeShot | null>(null);

	/** What is on show: a picture is only ever used for this tab at this address. */
	const pageKey = () => `${active ?? ''}|${current?.url ?? ''}`;

	async function takePicture(): Promise<FreezeShot | null> {
		const tab = active;

		if (tab === null) return null;

		const shot = readFreezeShot(await call('freezeFrame', { tab }));

		if (!shot) return null;

		// decoded before it is handed over, so it is painted the moment it is shown (no blank frame before the page steps aside)
		const decoded = new Image();

		decoded.src = shot.url;
		await decoded.decode().catch(() => {});

		return shot;
	}

	function nextFrame(): Promise<void> {
		return new Promise((resolve) => requestAnimationFrame(() => resolve()));
	}

	const divider = new DividerFreeze({
		// placed (the desktop app answered) and drawn (one frame later): only then does the picture go, so no blank frame lies between them
		bringBack: async () => {
			stepped = false;
			last = '';
			await place(true);
			await nextFrame();
		},
		capture: takePicture,
		key: pageKey,
		show: (shot) => (pic = shot),
		stepAside: () => (stepped = true)
	});
	let wasDragging = false;

	// the divider is held: nothing is asked until the pointer has really moved; a release brings the page back, then the picture goes
	$effect(() => {
		const on = sidePanel.dragging;
		const distance = sidePanel.dragDistance;

		untrack(() => {
			if (on && !wasDragging) divider.down();

			if (on) divider.move(distance);

			if (!on && wasDragging) void divider.up();

			wasDragging = on;
		});
	});

	// the pointer is over the divider: the picture is taken ahead of time and refreshed now and then, so a drag can show it in the same frame the page steps aside
	$effect(() => {
		if (!sidePanel.hovering) {
			untrack(() => divider.leave());

			return;
		}

		untrack(() => divider.hover());

		const again = setInterval(() => divider.hover(), 1000);

		return () => clearInterval(again);
	});

	// the page changed under a picture (another tab, another address): the picture would be of the wrong page, so it goes
	$effect(() => {
		const key = pageKey();

		untrack(() => divider.pageChanged(key));
	});

	// the person went to another tab (the agent opened a page, or they picked one): a frozen picture of the old one goes away
	$effect(() => {
		if (frozen && active !== null && active !== frozen.tab) unfreeze('left');
	});

	// the chat on screen changed under this panel: say where the panel is for the new chat now, not at the next heartbeat (the desktop app keeps the incoming page hidden until then)
	$effect(() => {
		void conversationsStore.activeConversation?.id;

		untrack(() => {
			last = '';
			void place(true);
		});
	});

	onDestroy(() => {
		divider.destroy();
		ink.discard();

		if (picking) void call('pickStop'); // the panel closed or changed tab while picking: the layer must not stay on the page

		if (frozen) void call('markupRelease'); // the panel closed or changed tab while frozen: the live view must not stay hidden

		clearInterval(timer);
		clearInterval(signInTimer);
		cancelAnimationFrame(frame);
		clearInterval(beat);
		for (const name of NUDGE) window.removeEventListener(name, nudge, { capture: true });
		window.visualViewport?.removeEventListener('resize', nudge);
		overlays?.disconnect();
		resizes?.disconnect();
		void call('undock');
	});
</script>

<div class="flex h-full min-h-0 flex-col" data-testid="live-browser">
	<div bind:clientWidth={panelWidth} bind:this={chrome} class="border-b border-border" data-layout={layout.compact ? 'compact' : 'wide'} data-testid="live-chrome">
		{#if !layout.compact}
			<BrowserTabsRow {active} onclose={(tab) => void closeTab(tab)} onnew={() => void newTab()} onselect={(tab) => void showTab(tab)} {tabs} />
		{/if}

		<BrowserBar
			bind:address
			bind:addressInput
			bind:askButton
			bind:editing
			bind:moreButton
			bind:tabsButton
			askDisabled={!askReady}
			{askOn}
			bookmarked={isBookmarked}
			{canBack}
			{canForward}
			hasPage={Boolean(current)}
			{layout}
			{moreOpen}
			onask={() => void toggleAsk()}
			onback={() => void call('nav', { to: 'back' }).then(refresh)}
			onforward={() => void call('nav', { to: 'forward' }).then(refresh)}
			onmore={toggleMore}
			onreload={() => void call('nav', { to: 'reload' })}
			onstar={toggleBookmark}
			onsubmit={(value) => void go(value)}
			ontabs={toggleTabs}
			{signedIn}
			tabCount={tabs.length}
			{tabsOpen}
		/>

		{#if tabsOpen && layout.compact}
			<BrowserTabList {active} onclose={(tab) => void closeTab(tab)} ondismiss={() => { tabsOpen = false; tabsButton?.focus(); }} onnew={() => void newTab()} onselect={(tab) => { tabsOpen = false; tabsButton?.focus(); void showTab(tab); }} {tabs} />
		{/if}

		{#if moreOpen}
			<BrowserMoreMenu
				{bookmarks}
				{canForward}
				hasChat={Boolean(conversationsStore.activeConversation?.id)}
				{layout}
				onclose={() => { moreOpen = false; moreButton?.focus(); }}
				ondownloads={() => { const id = conversationsStore.activeConversation?.id;

 if (id) void goto(memoryLinks.files(id)); }}
				onforward={() => void call('nav', { to: 'forward' }).then(refresh)}
				onopen={(url) => void go(url)}
				onreload={() => void call('nav', { to: 'reload' })}
				onremove={(url) => saveBookmarks(bookmarks.filter((b) => b.url !== url))}
				onsignins={() => void goto(resolve(ROUTES.SIGNINS))}
				{signedIn}
			/>
		{/if}

		{#if note || askNote || markNotice}
			<div class="space-y-1 px-3 pb-1.5">
				{#if note}<p class="text-caption text-destructive">{note}</p>{/if}

				{#if askNote}
					<p class="text-caption text-muted-foreground" data-testid="ask-browser-note" role="status">{askNote}</p>
				{/if}

				{#if markNotice}
					<p class="flex items-start gap-1.5 text-caption text-muted-foreground" data-testid="ask-password-notice" role="status"><LockKeyIcon class="mt-0.5 shrink-0" size={14} />{markNotice}</p>
				{/if}
			</div>
		{/if}
	</div>
	<!-- the live page is placed over this area by the desktop app -->
	<div bind:this={area} class="relative min-h-0 flex-1" data-testid="live-area">
		{#if tabs.length === 0}
			<div class="flex h-full items-center justify-center p-6 text-center text-body-sm text-muted-foreground">Type an address above. I can use this same page when you ask me to.</div>
		{/if}

		{#if pic}
			<!-- the page as it was when the divider was grabbed, over the area while the live page is aside (C-384): display only, never kept -->
			<div aria-hidden="true" class="pointer-events-none absolute inset-0 select-none overflow-hidden bg-background" data-testid="live-freeze-layer">
				<img style:height="{pic.height}px" style:width="{pic.width}px" alt="" class="absolute top-0 left-0 max-w-none" data-testid="live-freeze" draggable="false" src={pic.url} />
			</div>
		{/if}

		{#if frozen}
			{#key frozen.picture}
				<AskBrowserFrozen bridge={{ run: call }} {ink} onchanged={() => { unfreeze('left'); askNote = WEB_REFUSAL_TEXT.changed; }} ondone={unfreeze} onpassword={() => (markNotice = LOCKED_TEXT)} picture={frozen.picture} startOn={frozen.startOn} tab={frozen.tab} />
			{/key}
		{/if}
	</div>

	{#if askOn && !frozen}
		<!-- the toolbar (#770's pill) as a slim strip under the page: the page area shrinks by its height, so nothing covers the native page -->
		<div bind:this={askStrip} data-testid="ask-live-strip" onkeydown={askKeydown} role="presentation">
			<AskPill donetestid="ask-live-close" float="strip" {ink} onadd={() => void freeze(false, true, 'select')} ondone={() => void closeAsk()} ondrop={() => void cancelPick()} ontool={(tool) => void askTool(tool)} onwhole={() => void askWholePage()} pending={pending !== null} ready={askReady} selectHint="Point at paragraphs, headings, rows on the page" wholeLabel="Ask about this whole page" />
		</div>
	{/if}

	{#if picking}
		<AskPickBar label={pending?.label ?? (commenting ? `Card ${askStore.items(currentAskKey()).findIndex((i) => i.id === commenting) + 1}` : '')} mode={pending ? 'pending' : commenting ? 'editing' : 'idle'} oncancel={cancelPick} ondone={closeAsk} oninput={typeInBar} onsubmit={submitPick} preview={pending?.preview ?? ''} value={typed} />
	{/if}
</div>
