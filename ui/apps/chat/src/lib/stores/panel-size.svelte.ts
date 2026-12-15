/**
 * How wide the side panel is, and the divider that sets it: the width (one for every chat, kept in the settings file), Maximize, and the divider's drag and hover state that the live browser page
 * reads to freeze its picture (C-384). Split from the tab store (side-panel.svelte.ts extends this, so `sidePanel.width`, `sidePanel.resize()` and the rest are unchanged).
 */
import { appStorage } from '#lib/services/app-storage.ts';
import { clampPanelWidth } from '#lib/utils/panel-width.ts';

const DEFAULT_WIDTH = 440;
const WIDTH_KEY = 'Margin.sidePanelWidth';

export const SIDE_PANEL_MIN = 320;
const CENTER_MIN = 360; // the chat column keeps at least this much
const SIDEBAR_ROOM = 280; // the left sidebar, when it is open

export class PanelSize {
	dragDistance = $state(0);
	/** The divider is held, and how far (px) the pointer has gone from where it went down. The live page reads these: it asks for its picture once the pointer has really moved (C-384). */
	dragging = $state(false);
	/** The pointer is over the divider: the live page takes its picture ahead of time, so a drag can show it at once (C-384). */
	hovering = $state(false);
	/** true while the panel is widened to nearly the whole window by the Maximize button; the width it came from is kept in `widthBeforeMax` */
	maximized = $state(false);
	width = $state(Math.max(SIDE_PANEL_MIN, Number(appStorage.getItem(WIDTH_KEY)) || DEFAULT_WIDTH));
	/** the window's width, kept as state so the limits below follow a resized window (a plain window.innerWidth read is not tracked) */
	private viewport = $state(typeof window === 'undefined' ? 1440 : window.innerWidth);
	private widthBeforeMax = DEFAULT_WIDTH;

	clamp(width: number): number {
		return clampPanelWidth(width, SIDE_PANEL_MIN, this.maximized ? this.fullWidth() : this.maxWidth());
	}

	constructor() {
		if (typeof window !== 'undefined') window.addEventListener('resize', () => (this.viewport = window.innerWidth));
	}

	dragEnd() {
		this.dragging = false;
		this.dragDistance = 0;
	}

	dragReach(distance: number) {
		if (distance > this.dragDistance) this.dragDistance = distance;
	}

	dragStart() {
		this.dragDistance = 0;
		this.dragging = true;
	}

	hoverOver(on: boolean) {
		this.hovering = on;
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
