/**
 * The panel on the right (like Codex and Claude desktop): files, the agent's browser, tasks, the context (what is in the next
 * prompt) and the logs open here, beside
 * the chat, instead of inside the page. Its width is dragged by its left edge; whether it is open and how wide are
 * kept with the other settings.
 */
import { appStorage } from '#lib/services/app-storage.ts';
import type { ScheduledRunRef } from '#lib/types/database.d.ts';
import { clampPanelWidth } from '#lib/utils/panel-width.ts';

/** 'runs' is not a normal tab: it exists only while a scheduled run's own chat is on screen. */
export type SidePanelTab = 'files' | 'browser' | 'tasks' | 'context' | 'logs' | 'runs';

const OPEN_KEY = 'Margin.sidePanelOpen';
const WIDTH_KEY = 'Margin.sidePanelWidth';
const TAB_KEY = 'Margin.sidePanelTab';

export const SIDE_PANEL_MIN = 320;
const CENTER_MIN = 520; // the chat column keeps at least this much
const SIDEBAR_ROOM = 280; // the left sidebar, when it is open
const TABS: SidePanelTab[] = ['files', 'browser', 'tasks', 'context', 'logs'];

function storedTab(): SidePanelTab {
	const value = appStorage.getItem(TAB_KEY);

	return TABS.find((t) => t === value) ?? 'files';
}

class SidePanelStore {
	/** How many dialogs are open over the window: the live browser page (a native view) steps aside while any is. */
	covered = $state(0);
	/** the file shown in the Files tab (a path in the sandbox's /work), or null for the list */
	file = $state<string | null>(null);
	// always closed when the app opens: the chat gets the whole window until you ask for the panel
	isOpen = $state(false);
	/** the scheduled run whose chat is on screen, else null: while set, the Runs tab exists */
	runRef = $state<ScheduledRunRef | null>(null);
	tab = $state<SidePanelTab>(storedTab());
	width = $state(Math.max(SIDE_PANEL_MIN, Number(appStorage.getItem(WIDTH_KEY)) || 440));

	/** the tab to go back to when the run chat is left */
	private beforeRuns: SidePanelTab = 'files';

	clamp(width: number): number {
		return clampPanelWidth(width, SIDE_PANEL_MIN, this.maxWidth());
	}

	close() {
		this.isOpen = false;
		appStorage.setItem(OPEN_KEY, '0');
	}

	cover() {
		this.covered += 1;
	}

	/** The widest the panel may be in this window: never more than leaves the sidebar and the chat their room. */
	maxWidth(): number {
		const room = typeof window === 'undefined' ? 1000 : window.innerWidth - SIDEBAR_ROOM - CENTER_MIN;

		return Math.min(1200, Math.max(SIDE_PANEL_MIN, room));
	}

	/** Set while dragging (not saved until the drag ends). The chat beside it always keeps room: at least CENTER_MIN wide. */
	resize(width: number) {
		this.width = this.clamp(width);
	}

	saveWidth() {
		appStorage.setItem(WIDTH_KEY, String(this.width));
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

		if (tab === 'files') this.file = file;

		this.isOpen = true;
		appStorage.setItem(OPEN_KEY, '1');

		if (tab !== 'runs') appStorage.setItem(TAB_KEY, tab);
	}

	toggle() {
		if (this.isOpen) this.close();
		else this.show(this.tab, this.file);
	}

	uncover() {
		this.covered = Math.max(0, this.covered - 1);
	}
}

export const sidePanel = new SidePanelStore();
