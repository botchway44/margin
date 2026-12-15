/**
 * The panel on the right (like Codex and Claude desktop): files, the agent's browser, tasks, the context (what is in the next
 * prompt) and the logs open here, beside
 * the chat, instead of inside the page. Its width is dragged by its left edge; whether it is open and how wide are
 * kept with the other settings.
 */
import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/chat-form.constants.ts';
import { appStorage } from '#lib/services/app-storage.ts';
import type { ScheduledRunRef } from '#lib/types/database.d.ts';
import { clampPanelWidth } from '#lib/utils/panel-width.ts';

/** 'runs' is not a normal tab: it exists only while a scheduled run's own chat is on screen. */
export type SidePanelTab = 'files' | 'browser' | 'tasks' | 'context' | 'logs' | 'runs';

const OPEN_KEY = 'Margin.sidePanelOpen';
const DEFAULT_WIDTH = 440;
const WIDTH_KEY = 'Margin.sidePanelWidth';
const TAB_KEY = 'Margin.sidePanelTab';

export const SIDE_PANEL_MIN = 320;
const CENTER_MIN = 360; // the chat column keeps at least this much
const SIDEBAR_ROOM = 280; // the left sidebar, when it is open
const TABS: SidePanelTab[] = ['files', 'browser', 'tasks', 'context', 'logs'];

function storedTab(): SidePanelTab {
	const value = appStorage.getItem(TAB_KEY);

	return TABS.find((t) => t === value) ?? 'files';
}

/** What a chat attachment opened in the Files tab holds: a picture or a PDF, both from an attachment in a chat (docs/plans/select-and-ask.md 3.7, docs/plans/chat-pdf-in-panel.md). Held in memory only. */
interface PanelDocBase {
	name: string;
	/** the chat it was opened from (its ask key): it is shown only there */
	chat: string;
}

export interface PanelImageDoc extends PanelDocBase {
	kind: 'image';
	/** a data or object address of the picture */
	url: string;
}

export interface PanelPdfDoc extends PanelDocBase {
	kind: 'pdf';
	/** the file's bytes, read when the viewer opens it (no copy is made at open time) */
	bytes: () => Promise<ArrayBuffer>;
	/** the key its markers and cards are kept under: one attachment, even when two share a name */
	key: string;
	/** the size, when known, so a file over the cap is refused before anything is read */
	size?: number;
}

export type PanelDoc = PanelImageDoc | PanelPdfDoc;

class SidePanelStore {
	/** How many dialogs are open over the window: the live browser page (a native view) steps aside while any is. */
	covered = $state(0);
	/** set when the draft chat's first message is sent, until the page shows the new chat */
	private draftSent = false;
	/** a chat attachment shown in the Files tab in place of the list, or null */
	doc = $state<PanelDoc | null>(null);
	/** a page of the PDF shown in the Files tab that was asked for ("Show in panel" on a card): the viewer takes it once it is open */
	wantPage = $state<number | null>(null);
	/** the file shown in the Files tab (a path in the sandbox's /work), or null for the list */
	file = $state<string | null>(null);
	// always closed when the app opens: the chat gets the whole window until you ask for the panel
	isOpen = $state(false);
	/** true while the panel is widened to nearly the whole window by the Maximize button; the width it came from is kept in `widthBeforeMax` */
	maximized = $state(false);
	/** the scheduled run whose chat is on screen, else null: while set, the Runs tab exists */
	runRef = $state<ScheduledRunRef | null>(null);
	tab = $state<SidePanelTab>(storedTab());

	width = $state(Math.max(SIDE_PANEL_MIN, Number(appStorage.getItem(WIDTH_KEY)) || 440));
	/** the tab to go back to when the run chat is left */
	private beforeRuns: SidePanelTab = 'files';
	/** the window's width, kept as state so the limits below follow a resized window (a plain window.innerWidth read is not tracked) */
	private viewport = $state(typeof window === 'undefined' ? 1440 : window.innerWidth);

	private widthBeforeMax = 440;

	clamp(width: number): number {
		return clampPanelWidth(width, SIDE_PANEL_MIN, this.maximized ? this.fullWidth() : this.maxWidth());
	}

	close() {
		this.isOpen = false;
		appStorage.setItem(OPEN_KEY, '0');
	}

	constructor() {
		if (typeof window !== 'undefined') window.addEventListener('resize', () => (this.viewport = window.innerWidth));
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

	/** Opens a chat attachment in the Files tab, through the same viewer as a file, so Area and Draw work on it. */
	openDoc(doc: PanelDoc) {
		this.show('files');
		this.doc = doc;
	}

	/** Called with the chat the page shows: an attachment opened from another chat is let go, so chat A's picture or PDF is never in chat B's Files tab. */
	showingChat(key: string) {
		if (this.doc && this.doc.chat !== key) this.doc = null;
	}

	/** The new-chat page's first message is being sent: an attachment opened from there will belong to the chat that is made. */
	draftSending() {
		this.draftSent = this.doc?.chat === NEW_CHAT_DRAFT_KEY;
	}

	/** The chat the first message made exists (called before the page moves to it): the attachment goes to THAT chat, by its id, and to no other. */
	draftBecame(id: string) {
		if (this.draftSent && this.doc?.chat === NEW_CHAT_DRAFT_KEY) this.doc = { ...this.doc, chat: id };

		this.draftSent = false;
	}

	/** The send ended (or failed): nothing waits for a chat any more. */
	draftSettled() {
		this.draftSent = false;
	}

	/** Called with the run the page shows (or null). Entering a run chat selects Runs; leaving it returns to the earlier tab. */
	setRun(ref: ScheduledRunRef | null) {
		const had = this.runRef !== null;

		this.runRef = ref;

		if (ref && !had) {
			this.beforeRuns = this.tab === 'runs' ? 'files' : this.tab;
			this.tab = 'runs';
		} else if (!ref && this.tab === 'runs') {
			this.tab = this.beforeRuns;
		}
	}

	show(tab: SidePanelTab, file: string | null = null) {
		this.tab = tab;
		// a page asked for belongs to the one show() that set it right after: any other open lets it go, so a later PDF never jumps to it
		this.wantPage = null;

		if (tab === 'files') {
			this.file = file;
			this.doc = null;
		}

		this.isOpen = true;
		appStorage.setItem(OPEN_KEY, '1');

		if (tab !== 'runs') appStorage.setItem(TAB_KEY, tab);
	}

	toggle() {
		if (this.isOpen) this.close();
		else this.show(this.tab, this.file);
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
