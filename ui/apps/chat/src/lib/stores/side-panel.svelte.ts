/**
 * The panel on the right (like Codex and Claude desktop): one strip of tabs (browser pages, files you opened, and the views: Files, Tasks, Context, Logs and Runs) over what the
 * active tab shows, beside the chat (docs/plans/panel-tabs.md). The strip's rules are in panel-tabs.ts; this holds the one on screen and keeps it per chat.
 *
 * What is in it belongs to the chat on screen (docs/plans/per-chat-panel.md): open or closed, the tabs and the active one, each file's PDF page and scroll.
 * Going to another chat saves the one left and shows the one arrived at (a chat with no record is clean); the records are kept in the settings
 * file (stores/panel-by-chat.ts), so a chat whose panel was open opens it again after a restart. A picture opened from an attachment is kept in memory
 * only. Only the width is the same for every chat, and it is dragged by the panel's left edge.
 */
import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/chat-form.constants.ts';
import { appStorage } from '#lib/services/app-storage.ts';
import type { ScheduledRunRef } from '#lib/types/database.d.ts';
import { clampPanelWidth } from '#lib/utils/panel-width.ts';
import { untrack } from 'svelte';
import { type ChatPanel, cleanPanel, isClean, OLD_PANEL_KEYS, PANEL_BY_CHAT_KEY, type PanelTab, parsePanels, remember, serializePanels } from './panel-by-chat.ts';
import { type BrowserPage, panelBrowser } from './panel-browser.svelte.ts';
import type { PanelDoc } from './panel-doc.ts';
import { activeItem, closeItem, docItem, emptyState, fileItem, fromRecord, openItem, type PanelItem, type PanelState, selectItem, syncBrowser, toRecord, updateFile, viewItem } from './panel-tabs.ts';

export type { PanelDoc, PanelImageDoc, PanelPdfDoc } from './panel-doc.ts';

/** 'runs' is not a normal tab: it exists only while a scheduled run's own chat is on screen. */
export type SidePanelTab = PanelTab | 'runs';

const DEFAULT_WIDTH = 440;
const WIDTH_KEY = 'Margin.sidePanelWidth';

export const SIDE_PANEL_MIN = 320;
const CENTER_MIN = 360; // the chat column keeps at least this much
const SIDEBAR_ROOM = 280; // the left sidebar, when it is open
const SCROLL_SAVE_MS = 400;

/** Tells the desktop app's browser about a chat (it owns the chat's tabs). Nothing happens outside the desktop app, or where there is no window at all (a test). */
function tellBrowser(action: 'adoptDraft' | 'forgetChat', chat: string) {
	if (typeof window === 'undefined') return;

	void window.desktop?.browser?.run(action, { chat })?.catch(() => undefined);
}

class SidePanelStore {
	/** How many dialogs are open over the window: the live browser page (a native view) steps aside while any is. */
	covered = $state(0);
	/** set when the draft chat's first message is sent, until the page shows the new chat */
	private draftSent = false;
	/** the chat the panel shows now (its ask key, or the new-chat page's), or null before the page has said */
	private chat: string | null = null;
	/** a chat attachment shown in its own tab, or null (its tab is `doc` in the strip) */
	doc = $state<PanelDoc | null>(null);
	/** the hidden browser (the one scheduled jobs use) is shown, as pictures, in place of the live page */
	hiddenBrowser = $state(false);
	/** the pictures opened from attachments, by chat: the ones of the chats not on screen */
	private docs = new Map<string, PanelDoc>();
	/** a page of the PDF shown in a file tab that was asked for ("Show in panel" on a card): the viewer takes it once it is open */
	wantPage = $state<number | null>(null);
	/** the tabs of the chat on screen, and which one is shown */
	private strip = $state<PanelState>(emptyState());
	/** a browser tab was asked for and the desktop app has not answered yet: the answer is shown when it comes */
	private wantBrowser = false;
	/** the panel is open for the chat on screen; a chat the panel was never opened in has it closed */
	isOpen = $state(false);
	/** the records of every chat, in memory (and in the settings file, but for the new-chat page's) */
	private panels = parsePanels(appStorage.getItem(PANEL_BY_CHAT_KEY));
	private scrollTimer: ReturnType<typeof setTimeout> | undefined;
	/** true while the panel is widened to nearly the whole window by the Maximize button; the width it came from is kept in `widthBeforeMax` */
	maximized = $state(false);
	/** the scheduled run whose chat is on screen, else null: while set, the Runs tab exists */
	runRef = $state<ScheduledRunRef | null>(null);

	width = $state(Math.max(SIDE_PANEL_MIN, Number(appStorage.getItem(WIDTH_KEY)) || 440));
	/** the tab to go back to when the run chat is left */
	private beforeRuns: string | null = null;
	/** the window's width, kept as state so the limits below follow a resized window (a plain window.innerWidth read is not tracked) */
	private viewport = $state(typeof window === 'undefined' ? 1440 : window.innerWidth);

	private widthBeforeMax = 440;

	clamp(width: number): number {
		return clampPanelWidth(width, SIDE_PANEL_MIN, this.maximized ? this.fullWidth() : this.maxWidth());
	}

	close() {
		this.isOpen = false;
		this.save();
	}

	constructor() {
		if (typeof window !== 'undefined') window.addEventListener('resize', () => (this.viewport = window.innerWidth));

		panelBrowser.listen((tabs, active) => this.browserListed(tabs, active));

		// before the panel was kept per chat these two were one setting for the whole app: dropped, never copied to a chat (it starts clean)
		for (const old of OLD_PANEL_KEYS) if (appStorage.getItem(old) !== null) appStorage.removeItem(old);
	}

	/** The tabs of the chat on screen, in order. */
	get items(): PanelItem[] {
		return this.strip.items;
	}

	/** The id of the tab on screen, or null (the empty state). */
	get activeId(): string | null {
		return this.strip.active;
	}

	get active(): PanelItem | null {
		return activeItem(this.strip);
	}

	/** Which kind of thing is on screen, in the words the panel always used (a file or an attachment is "files"; nothing open reads as "files" too: see `active`). */
	get tab(): SidePanelTab {
		const now = this.active;

		return now?.kind === 'browser' ? 'browser' : now?.kind === 'view' ? now.view : 'files';
	}

	/** The file on screen (a path in the sandbox's /work), or null when the active tab is not a file. */
	get file(): string | null {
		const now = this.active;

		return now?.kind === 'file' ? now.path : null;
	}

	/** The PDF page of the file on screen that was on screen, or null: the viewer starts there. */
	get page(): number | null {
		const now = this.active;

		return now?.kind === 'file' ? now.page : null;
	}

	/** How far the text file on screen was scrolled (px), or null: the viewer starts there. */
	get scroll(): number | null {
		const now = this.active;

		return now?.kind === 'file' ? now.scroll : null;
	}

	/** The chat the panel shows now, for what is kept per chat beside it (null before the page has said). */
	get chatKey(): string | null {
		return this.chat;
	}

	/** The PDF viewer moved to this page. */
	setPage(n: number) {
		const now = this.active;

		if (now?.kind !== 'file' || n === now.page) return;

		this.apply(updateFile(this.strip, now.id, { page: n }));
	}

	/** The text file was scrolled to `top` px: kept a moment after the scrolling stops. */
	setScroll(top: number) {
		const now = this.active;

		if (now?.kind !== 'file') return;

		this.strip = updateFile(this.strip, now.id, { scroll: Math.max(0, Math.round(top)) });
		clearTimeout(this.scrollTimer);
		this.scrollTimer = setTimeout(() => this.save(), SCROLL_SAVE_MS);
	}

	/** A chat was deleted: its record and its picture go with it. */
	forget(key: string) {
		// the chat on screen was deleted: leaving it must not write its record again
		if (this.chat === key) this.chat = null;

		// its browser tabs go with it (the desktop app owns them: desktop/browser/controller.js)
		tellBrowser('forgetChat', key);

		this.panels.delete(key);
		this.docs.delete(key);
		this.write();
	}

	/** What the panel shows for the chat on screen, as a record (the Runs tab and a picture are never saved: they are memory only). */
	private snapshot(): ChatPanel {
		return toRecord(this.strip, this.isOpen);
	}

	/** Shows a new strip (every change of the tabs goes through here): the browser page of the active tab is brought to the front on the desktop app, then it is kept. */
	private apply(next: PanelState) {
		this.strip = next;

		const now = this.active;

		if (now?.kind === 'browser' && now.tab !== null && now.tab !== panelBrowser.active) void panelBrowser.show(now.tab);

		this.save();
	}

	/** The desktop app's list of browser pages was read: the strip's browser tabs follow it. */
	private browserListed(tabs: BrowserPage[], active: number | null) {
		if (this.chat === null) return;

		let next = syncBrowser(this.strip, tabs.map((t) => t.tab), active);

		// a browser tab was asked for (the shortcut, the +): it is the one shown as soon as it exists
		if (this.wantBrowser && next.items.some((i) => i.kind === 'browser')) {
			const want = active === null ? undefined : next.items.find((i) => i.kind === 'browser' && i.tab === active);

			next = { ...next, active: (want ?? next.items.filter((i) => i.kind === 'browser').at(-1))?.id ?? next.active };
			this.wantBrowser = false;
		}

		if (JSON.stringify(next) !== JSON.stringify(this.strip)) this.apply(next);
	}

	/** Keeps the chat on screen's panel (a chat that looks as a clean one would is not kept at all). */
	private save() {
		if (this.chat === null) return;

		const now = this.snapshot();

		if (isClean(now)) this.panels.delete(this.chat);
		else remember(this.panels, this.chat, now);

		this.write();
	}

	private write() {
		clearTimeout(this.scrollTimer);
		appStorage.setItem(PANEL_BY_CHAT_KEY, serializePanels(this.panels));
	}

	cover() {
		this.covered += 1;
	}

	/** The divider is held, and how far (px) the pointer has gone from where it went down. The live page reads these: it asks for its picture once the pointer has really moved (C-384). */
	dragging = $state(false);
	dragDistance = $state(0);

	/** The pointer is over the divider: the live page takes its picture ahead of time, so a drag can show it at once (C-384). */
	hovering = $state(false);

	hoverOver(on: boolean) {
		this.hovering = on;
	}

	dragStart() {
		this.dragDistance = 0;
		this.dragging = true;
	}

	dragReach(distance: number) {
		if (distance > this.dragDistance) this.dragDistance = distance;
	}

	dragEnd() {
		this.dragging = false;
		this.dragDistance = 0;
	}

	/** The widest the panel may be in this window: never more than leaves the sidebar and the chat their room. */
	maxWidth(): number {
		return Math.min(1200, Math.max(SIDE_PANEL_MIN, this.windowWidth() - SIDEBAR_ROOM - CENTER_MIN));

	}

	/** Double-click on the divider: the standard width again (kept). */
	resetWidth() {
		this.resize(DEFAULT_WIDTH);
		this.saveWidth();
	}

	/** Set while dragging (not saved until the drag ends). The chat beside it always keeps room: at least CENTER_MIN wide. */
	resize(width: number) {
		this.maximized = false;
		this.width = this.clamp(width);
	}

	saveWidth() {
		appStorage.setItem(WIDTH_KEY, String(this.width));
	}

	/** Opens a chat attachment in its own tab, through the same viewer as a file, so Area and Draw work on it. */
	openDoc(doc: PanelDoc) {
		this.doc = doc;
		this.isOpen = true;
		this.apply(openItem(this.strip, docItem()));
	}

	/** Opens (or selects) a tab and opens the panel on it. */
	openTab(item: PanelItem) {
		this.wantPage = null;
		this.isOpen = true;
		this.apply(openItem(this.strip, item));
	}

	/** Selects a tab of the strip. */
	selectTab(id: string) {
		this.wantPage = null;
		this.apply(selectItem(this.strip, id));
	}

	/** Closes a tab. A browser page is closed on the desktop app too; a file, a view and the board are not deleted by it. */
	closeTab(id: string) {
		const item = this.strip.items.find((i) => i.id === id);

		if (!item) return;

		if (item.kind === 'browser' && item.tab !== null) void panelBrowser.close(item.tab);

		if (item.kind === 'doc') {
			this.doc = null;

			if (this.chat !== null) this.docs.delete(this.chat);
		}

		this.apply(closeItem(this.strip, id));
	}

	/** The Files list again: back from a file or an attachment. */
	backToFiles() {
		this.openTab(viewItem('files'));
	}

	/**
	 * A browser page: the last one. With none in the strip the desktop app is asked (the page the agent just opened shows up in its list); `make` says a blank page is made when it still has
	 * none (the shortcut), which a page that was just opened by the agent must never do. Without the desktop app the hidden browser's pictures stand in.
	 */
	private showBrowser(make: boolean) {
		const last = this.strip.items.filter((i) => i.kind === 'browser').at(-1);

		if (last) this.apply(openItem(this.strip, last));
		else if (typeof window !== 'undefined' && window.desktop?.browser) {
			this.wantBrowser = true;
			void (make ? panelBrowser.ensure() : panelBrowser.refresh());
		} else this.apply(openItem(this.strip, { id: 'pending-peek', kind: 'browser', tab: null }));
	}

	/** Option+Cmd+2: the last browser tab, or a new one when there is none. */
	browserTab() {
		this.wantPage = null;
		this.isOpen = true;
		this.showBrowser(true);
	}

	/** The +'s Browser tab: a new blank page, shown when the desktop app has made it. */
	newBrowserTab() {
		this.isOpen = true;

		if (typeof window !== 'undefined' && window.desktop?.browser) {
			this.wantBrowser = true;
			void panelBrowser.open();
		} else this.showBrowser(false);
	}

	/**
	 * Called with the chat the page shows, BEFORE setRun and the browser's openChat (a chat's own panel must be on screen first): the chat left is
	 * saved, the chat arrived at is shown as it was left, or clean. The same chat again does nothing.
	 */
	showingChat(key: string) {
		untrack(() => {
			if (key === this.chat) return;

			if (this.chat !== null) {
				this.save();

				if (this.doc) this.docs.set(this.chat, this.doc);
				else this.docs.delete(this.chat);
			}

			const saved = this.panels.get(key) ?? cleanPanel();

			this.chat = key;
			// the desktop app's pages are read in step with this chat (its reply says which chat it is for), never the one before it
			panelBrowser.reset(key === NEW_CHAT_DRAFT_KEY ? null : key);
			// a run chat's Runs tab is set by setRun, which comes next; a chat's own tab is never "runs"
			this.runRef = null;
			this.beforeRuns = null;
			this.isOpen = saved.open;
			this.wantPage = null;
			this.wantBrowser = false;
			this.doc = this.docs.get(key) ?? null;
			this.strip = fromRecord(saved);

			// a picture or PDF opened from an attachment is memory only: its tab comes back with the chat
			if (this.doc) this.strip = { active: this.strip.active, items: [...this.strip.items, docItem()] };
			// opened or left, it is the most recently used now
			if (this.panels.has(key)) remember(this.panels, key, saved);
		});
	}

	/** The new-chat page's first message is being sent: what is open in the panel (and an attachment opened there) will belong to the chat that is made. */
	draftSending() {
		this.draftSent = true;
	}

	/** The chat the first message made exists (called before the page moves to it): the panel, and a picture or PDF, go to THAT chat, by its id, and to no other. */
	draftBecame(id: string) {
		if (this.draftSent) {
			// the browser tabs opened on the new-chat page are this chat's (the desktop app moves them; it must hear before the page moves to the chat)
			tellBrowser('adoptDraft', id);

			const draft = this.panels.get(NEW_CHAT_DRAFT_KEY);
			const picture = this.docs.get(NEW_CHAT_DRAFT_KEY);

			this.panels.delete(NEW_CHAT_DRAFT_KEY);
			this.docs.delete(NEW_CHAT_DRAFT_KEY);

			if (this.chat === NEW_CHAT_DRAFT_KEY) {
				this.chat = id;
				panelBrowser.rename(id);

				if (this.doc) this.doc = { ...this.doc, chat: id };

				this.save();
			} else {
				// the page already moved on before the chat was made: its record is moved all the same
				if (draft) remember(this.panels, id, draft);

				if (picture) this.docs.set(id, { ...picture, chat: id });

				this.write();
			}
		}

		this.draftSent = false;
	}

	/** The send ended (or failed): nothing waits for a chat any more. */
	draftSettled() {
		this.draftSent = false;
	}

	/** Called with the run the page shows (or null). Entering a run chat selects Runs; leaving it returns to the earlier tab. */
	setRun(ref: ScheduledRunRef | null) {
		const had = this.runRef !== null;
		const runs = viewItem('runs');

		this.runRef = ref;

		if (ref && !had) {
			this.beforeRuns = this.strip.active;
			this.strip = openItem(this.strip, runs);
		} else if (!ref && had) {
			const back = this.beforeRuns !== null && this.strip.items.some((i) => i.id === this.beforeRuns) ? this.beforeRuns : null;
			const closed = closeItem(this.strip, runs.id);

			this.beforeRuns = null;
			this.apply(this.strip.active === runs.id ? { ...closed, active: back ?? closed.active } : closed);
		}
	}

	/** Opens the panel on a tab: a view (Files, Tasks, Context, Logs, Runs), the Browser, or (with a path) that file as a tab of its own. */
	show(tab: SidePanelTab, file: string | null = null) {
		// a page asked for belongs to the one show() that set it right after: any other open lets it go, so a later PDF never jumps to it
		this.wantPage = null;
		this.isOpen = true;

		if (tab === 'browser') this.showBrowser(false);
		else this.apply(openItem(this.strip, tab === 'files' && file ? fileItem(file) : viewItem(tab)));
	}

	toggle() {
		if (this.isOpen) this.close();
		else {
			this.isOpen = true;
			this.save();
		}
	}

	/** One button: nearly the whole window, and back to the width it had. Not saved: the saved width stays the one the person dragged to. */
	toggleMaximize() {
		if (this.maximized) {
			this.maximized = false;
			this.width = this.clamp(this.widthBeforeMax);

			return;
		}

		this.widthBeforeMax = this.width;
		this.maximized = true;
		this.width = this.clamp(Number.MAX_SAFE_INTEGER);
	}

	uncover() {
		this.covered = Math.max(0, this.covered - 1);
	}

	/** Maximized: everything but the sidebar's room, so the chat may be covered while the person works in the panel. */
	private fullWidth(): number {
		return Math.max(SIDE_PANEL_MIN, this.windowWidth() - SIDEBAR_ROOM);
	}

	/** The window's width now; reading `viewport` first makes a caller's $derived/$effect re-run when the window is resized. */
	private windowWidth(): number {
		void this.viewport;

		return typeof window === 'undefined' ? 1440 : window.innerWidth;
	}
}

export const sidePanel = new SidePanelStore();
