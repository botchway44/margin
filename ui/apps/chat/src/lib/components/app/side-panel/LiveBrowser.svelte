<script lang="ts">
	/**
	 * The agent's browser, live in the side panel: a real Chromium page (the desktop app's own engine, as in Chrome
	 * and Edge) placed over this area, so you scroll, click, type and sign in as in any browser, and the agent can
	 * use the same tab. The page follows this area as the panel is resized; it goes back to its window when the panel
	 * closes or switches tabs.
	 */
	import AskBrowserFrozen from '#lib/components/app/ask/AskBrowserFrozen.svelte';
	import BrowserBar from '#lib/components/app/side-panel/browser/BrowserBar.svelte';
	import BrowserMoreMenu from '#lib/components/app/side-panel/browser/BrowserMoreMenu.svelte';
	import { currentAskKey } from '#lib/services/ask.service.ts';
	import { addWholePage } from '#lib/services/ask-pick.service.ts';
	import { browserCall as call, useChat } from '#lib/services/browser-call.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import { conversationsStore } from '#lib/stores/index.ts';
	import { panelBrowser } from '#lib/stores/panel-browser.svelte.ts';
	import { panelMenu } from '#lib/stores/panel-menu.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { type CapturedPage,readCapture } from '#lib/utils/annotate/browser-surface.ts';
	import type { InkTool } from '#lib/utils/ask/ink.svelte.ts';
	import { AskInk } from '#lib/utils/ask/ink.svelte.ts';
	import { LiveOverlay } from '#lib/utils/ask/live-overlay.svelte.ts';
	import { LivePick } from '#lib/utils/ask/live-pick.svelte.ts';
	import { WEB_REFUSAL_TEXT } from '#lib/utils/ask/web.ts';
	import { Bookmarks } from '#lib/utils/browser-bookmarks.svelte.ts';
	import { chromeLayout } from '#lib/utils/browser-chrome-layout.ts';
	import { parseLogins } from '#lib/utils/browser-logins.ts';
	import { DividerFreeze, type FreezeShot, readFreezeShot } from '#lib/utils/divider-freeze.ts';
	import { MenuStill } from '#lib/utils/menu-still.ts';
	import LockKeyIcon from 'phosphor-svelte/lib/LockKeyIcon';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';

	let area: HTMLDivElement | undefined = $state();
	/** everything above the page (the controls row, an open menu, notes): when its height changes the page moves with it */
	let chrome: HTMLDivElement | undefined = $state();
	/** the panel's width as measured on the bar: what fits in it, and what moves into More */
	let panelWidth = $state(0);
	/** under 1024 px: one 44 px row */
	let compact = $state(false);
	const layout = $derived(chromeLayout(panelWidth, compact));
	let moreOpen = $state(false);
	let addressInput = $state<HTMLInputElement | null>(null);
	let moreButton = $state<HTMLElement | null>(null);
	/** the ask toolbar is open (the arrow button is pressed) */
	let askOn = $state(false);
	// the pages are tabs of the panel's strip; this is the one on show (stores/panel-browser.svelte.ts)
	const active = $derived(panelBrowser.active);
	const current = $derived(panelBrowser.current);
	const canBack = $derived(panelBrowser.canBack);
	const canForward = $derived(panelBrowser.canForward);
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
	/** Pick sections (utils/ask/live-pick.svelte.ts): the layer on the live page, a pick waiting for its comment, a card's comment opened by a bubble */
	const pick = new LivePick({ call, clear: () => { markNotice = ''; askNote = ''; note = ''; }, ended: () => (askOn = false), lock: () => (markNotice = LOCKED_TEXT), place: () => void place(true), say: (line) => (askNote = line) });
	const bookmarks = new Bookmarks();
	let signedIn = $state(0);
	let signInTimer: ReturnType<typeof setInterval> | undefined;
	let beat: ReturnType<typeof setInterval> | undefined;
	const HEARTBEAT_MS = 1000;

	let last = '';
	let frame = 0;

	/**
	 * Put the live page exactly over the area below the toolbar: only the part of it that is on screen. The message carries the
	 * size of the window's page (innerWidth/innerHeight) the rectangle was measured in, so the desktop app can tell a rectangle
	 * measured in another window size or zoom (stale) from a current one, and hides the page instead of showing it in the wrong place.
	 * `force` sends it even if it did not change: that is the heartbeat, and what answers "the window changed under you".
	 */
	function place(force = false): Promise<boolean> {
		if (!area || sidePanel.covered > 0 || stepped || menuAside || overlayOpen) return Promise.resolve(false);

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

	/** The address box follows the page on show, unless it is being typed in. */
	$effect(() => {
		const url = panelBrowser.current?.url ?? '';

		if (!editing) address = url;
	});

	// a blank page was just opened (the +, Option+Cmd+T): the cursor goes in the address box
	$effect(() => {
		if (!panelBrowser.focusAddress || !addressInput) return;

		panelBrowser.focusAddress = false;
		void tick().then(() => {
			addressInput?.focus();
			addressInput?.select();
		});
	});

	// the desktop app could not be asked: the line says why
	$effect(() => {
		if (panelBrowser.error) note = panelBrowser.error;
	});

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
		const reply = await panelBrowser.go(full);

		note = reply.ok === true ? '' : `It did not open: ${String(reply.error ?? 'no reason was given')}`;
		void place(true);
		void countSignIns();
	}

	const LOCKED_TEXT = 'Ask is off on pages with a password box, so nothing was taken from it: no picture and no words.';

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

			if (how === 'done' && askOn && !pick.picking && !frozen) await askTool('select');
		});
	}

	// the marks follow the cards: numbers by their place in the list, the lit one by the pointer on its card
	$effect(() => {
		if (!pick.picking) return;

		const marks = askStore.items(currentAskKey()).flatMap((item, i) => (pick.ids.includes(item.id) ? [{ id: item.id, n: i + 1 }] : []));

		void call('pickMarks', { hot: askStore.hovered, marks });
	});

	// the person went to another tab or moved away from this panel: picking ends
	$effect(() => {
		if (pick.picking && active !== null && pick.tab !== null && active !== pick.tab) void pick.stop();
	});

	/** The arrow button: the toolbar opens with Select in hand (pick mode on the live page), or closes and ends picking. */
	async function toggleAsk() {
		if (askOn) return void closeAsk();

		closeMenus();
		askOn = true;
		pick.tab = active;
		await pick.start();

		// the page refused (a password box, a blank address): the line says why, and the toolbar does not stay open with nothing to pick
		if (!pick.picking) {
			askOn = false;

			return;
		}

	}

	/** The toolbar's X, or Escape: picking ends, and the focus goes back to the arrow button. */
	async function closeAsk() {
		askOn = false;
		await pick.stop(true);
		askButton?.focus();
	}

	/** The toolbar's tools: Select picks on the live page; Area, Pen, shapes and Text freeze the page into a picture and go on there. */
	async function askTool(tool: InkTool) {
		if (tool === 'select') {
			if (!pick.picking) {
				pick.tab = active;
				await pick.start();
			}

			return;
		}

		await pick.stop(true);
		await freeze(false, false, tool);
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

	/** a page is open that can be asked about (not a blank tab, not mid-capture, not frozen) */
	const askReady = $derived(Boolean(current?.url) && current?.url !== 'about:blank' && !marking && frozen === null);
	const isBookmarked = $derived(bookmarks.has(current?.url));

	// the ask toolbar and the comment box next to a picked element are the desktop app's own overlay above the page (desktop/browser/overlays.js): this page says what they show and hears what the person did
	const overlay = new LiveOverlay({ call, ink, on: () => askOn && frozen === null, onclose: () => void closeAsk(), ontool: (tool) => void askTool(tool), onwhole: () => void askWholePage(), pick, ready: () => askReady, tab: () => active });

	$effect(() => overlay.push());

	function closeMenus() {
		moreOpen = false;
	}

	function toggleMore() {
		// one menu at a time: the strip's + and views and the tab list close when this opens
		panelMenu.set(null);
		moreOpen = !moreOpen;

		// the sign-in count is a row of this menu: read it fresh when the menu opens
		if (moreOpen) void countSignIns();
	}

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
	let stopOverlay: (() => void) | undefined;
	let resizes: ResizeObserver | undefined;

	onMount(() => {
		overlays = watchOverlays();
		stopOverlay = overlay.listen();
		void call('markupRelease'); // a page that was reloaded while a picture was frozen must not stay hidden
		useChat(() => conversationsStore.activeConversation?.id ?? null);
		void panelBrowser.refresh().then(() => place(true));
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

	// a menu of the panel's strip opened: this menu closes (one at a time)
	$effect(() => {
		if (panelMenu.open !== null) moreOpen = false;
	});

	// a press outside the three-dots menu closes it (the page is a picture while it is open, so a press on it reaches this page)
	function outsideMore(event: PointerEvent) {
		if (!moreOpen || !(event.target instanceof Element)) return;

		if (event.target.closest('[data-testid="live-more-menu"], [data-testid="live-more"]')) return;

		moreOpen = false;
	}

	// the panel's width changes by dragging: follow it; a dialog over the window: step aside until it closes
	$effect(() => {
		void sidePanel.width;

		if (sidePanel.covered > 0 || stepped || menuAside) {
			// a dialog, or the divider being dragged (after its picture was taken): the page (a native view above the whole chat page) steps aside, once
			// (with a menu open the undock is sent every time: a refused dock may have cleared `last` while the page still shows from an earlier one, and it must never stay over the menu)
			if (last !== '' || menuAside) {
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
	/** a menu is open over the page (the panel's + / views / tab list, or the three-dots menu): the page is a still picture and steps aside, the menu floats above it (utils/menu-still.ts) */
	let menuAside = $state(false);
	let menuPic = $state<FreezeShot | null>(null);
	/** no still could be had: the page is hidden while the menu is open, and a line says so */
	let menuNote = $state(false);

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

	const still = new MenuStill({
		// placed (the desktop app answered) and drawn (one frame later): only then does the picture go
		bringBack: async () => {
			menuAside = false;
			last = '';
			await place(true);
			await nextFrame();
		},
		capture: takePicture,
		key: pageKey,
		onfailed: (failed) => (menuNote = failed),
		show: (shot) => (menuPic = shot),
		stepAside: () => (menuAside = true)
	});

	// any menu over the page (the panel's +, views and tab list, or the three-dots menu): the page is a still and the menu floats above it. A frozen Ask picture is already a picture in place.
	const menuUp = $derived((panelMenu.open !== null || moreOpen) && frozen === null);

	// the pointer or the keyboard is on a button that opens a menu (the strip's, or the three-dots): the picture is taken now, while the page is plainly on screen
	$effect(() => {
		void panelMenu.soon;
		untrack(() => still.prepare());
	});

	$effect(() => {
		const button = moreButton;
		const soon = () => still.prepare();

		button?.addEventListener('pointerenter', soon);
		button?.addEventListener('focus', soon);

		return () => {
			button?.removeEventListener('pointerenter', soon);
			button?.removeEventListener('focus', soon);
		};
	});

	$effect(() => {
		if (menuUp) void still.open();
		else void still.close();
	});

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

		untrack(() => {
			divider.pageChanged(key);
			still.pageChanged(key);
		});
	});

	// the person went to another tab (the agent opened a page, or they picked one): a frozen picture of the old one goes away
	$effect(() => {
		if (frozen && active !== null && active !== frozen.tab) unfreeze('left');
	});

	// the chat on screen changed under this panel: say where the panel is for the new chat now, not at the next heartbeat (the desktop app keeps the incoming page hidden until then)
	$effect(() => {
		void conversationsStore.activeConversation?.id;

		untrack(() => {
			// the three-dots menu belongs to the chat it was opened in (the strip's menus close in SidePanel)
			moreOpen = false;
			last = '';
			void place(true);
		});
	});

	onDestroy(() => {
		stopOverlay?.();
		overlay.clear();
		divider.destroy();
		still.destroy();
		ink.discard();

		if (pick.picking) void pick.dispose(); // the panel closed or changed tab while picking: the layer must not stay on the page

		if (frozen) void call('markupRelease'); // the panel closed or changed tab while frozen: the live view must not stay hidden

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

<svelte:window onpointerdowncapture={outsideMore} />

<div class="flex h-full min-h-0 flex-col" data-testid="live-browser">
	<div bind:clientWidth={panelWidth} bind:this={chrome} class="relative border-b border-border" data-layout={layout.compact ? 'compact' : 'wide'} data-testid="live-chrome">
		<BrowserBar
			bind:address
			bind:addressInput
			bind:askButton
			bind:editing
			bind:moreButton
			askDisabled={!askReady}
			{askOn}
			bookmarked={isBookmarked}
			{canBack}
			{canForward}
			hasPage={Boolean(current)}
			{layout}
			{moreOpen}
			onask={() => void toggleAsk()}
			onback={() => void panelBrowser.nav('back')}
			onforward={() => void panelBrowser.nav('forward')}
			onmore={toggleMore}
			onreload={() => void panelBrowser.nav('reload')}
			onstar={() => current && bookmarks.toggle(current)}
			onsubmit={(value) => void go(value)}
		/>

		{#if moreOpen}
			<BrowserMoreMenu
				bookmarks={bookmarks.list}
				{canForward}
				chatId={conversationsStore.activeConversation?.id ?? null}
				{layout}
				onclose={() => { moreOpen = false; moreButton?.focus(); }}
				onforward={() => void panelBrowser.nav('forward')}
				onhidden={() => (sidePanel.hiddenBrowser = true)}
				onopen={(url) => void go(url)}
				onreload={() => void panelBrowser.nav('reload')}
				onremove={(url) => bookmarks.remove(url)}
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
		{#if panelBrowser.loaded && !current}
			<div class="flex h-full items-center justify-center p-6 text-center text-body-sm text-muted-foreground">Type an address above. I can use this same page when you ask me to.</div>
		{/if}

		{#if pic}
			<!-- the page as it was when the divider was grabbed, over the area while the live page is aside (C-384): display only, never kept -->
			<div aria-hidden="true" class="pointer-events-none absolute inset-0 select-none overflow-hidden bg-background" data-testid="live-freeze-layer">
				<img style:height="{pic.height}px" style:width="{pic.width}px" alt="" class="absolute top-0 left-0 max-w-none" data-testid="live-freeze" draggable="false" src={pic.url} />
			</div>
		{/if}

		{#if menuPic}
			<!-- the page as it was when a menu opened over it: display only, never kept; the menu floats above this -->
			<div aria-hidden="true" class="pointer-events-none absolute inset-0 select-none overflow-hidden bg-background" data-testid="live-menu-still">
				<img style:height="{menuPic.height}px" style:width="{menuPic.width}px" alt="" class="absolute top-0 left-0 max-w-none" draggable="false" src={menuPic.url} />
			</div>
		{:else if menuAside && menuNote}
			<div class="flex h-full items-center justify-center p-6 text-center text-body-sm text-muted-foreground" data-testid="live-menu-hidden" role="status">The page is hidden while this menu is open.</div>
		{/if}

		{#if frozen}
			{#key frozen.picture}
				<AskBrowserFrozen bridge={{ run: call }} {ink} onchanged={() => { unfreeze('left'); askNote = WEB_REFUSAL_TEXT.changed; }} ondone={unfreeze} onpassword={() => (markNotice = LOCKED_TEXT)} picture={frozen.picture} startOn={frozen.startOn} tab={frozen.tab} />
			{/key}
		{/if}
	</div>

</div>
