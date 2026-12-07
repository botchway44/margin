/**
 * The Runs rail beside a scheduled run's chat: whether it is there, open, and how wide. Its width is dragged by its left
 * edge and kept with the other settings (not in the browser). The top-right keys (unread count, side panel switch) read
 * `reserved` so they move left of the rail instead of lying over its header.
 */
import { appStorage } from '#lib/services/app-storage.ts';
import { clampPanelWidth } from '#lib/utils/panel-width.ts';

const WIDTH_KEY = 'LlamaUi.runsRailWidth';

export const RUNS_RAIL_MIN = 256;
export const RUNS_RAIL_DEFAULT = 288;
const RUNS_RAIL_MAX = 560;
/** the round "Show runs" key at the top right, with its gap, while the rail is folded */
const OPEN_KEY_ROOM = 52;
const LARGE_SCREEN = 1024;
const SIDEBAR_ROOM = 280;
const CENTER_MIN = 400;

class RunsRailStore {
	/** a scheduled run's chat is on screen, so there is a rail (open or folded) */
	active = $state(false);
	open = $state(typeof window === 'undefined' ? true : window.innerWidth >= LARGE_SCREEN);
	width = $state(Math.max(RUNS_RAIL_MIN, Number(appStorage.getItem(WIDTH_KEY)) || RUNS_RAIL_DEFAULT));

	/** The widest the rail may be here: a phone's rail slides over the page and may take it nearly all; a laptop's keeps the chat its room. */
	maxWidth(): number {
		if (typeof window === 'undefined') return RUNS_RAIL_MAX;

		if (window.innerWidth < LARGE_SCREEN) return Math.max(RUNS_RAIL_MIN, window.innerWidth - 48);

		return Math.min(RUNS_RAIL_MAX, Math.max(RUNS_RAIL_MIN, window.innerWidth - SIDEBAR_ROOM - CENTER_MIN));
	}

	clamp(width: number): number {
		return clampPanelWidth(width, RUNS_RAIL_MIN, this.maxWidth());
	}

	/** Room the rail (or its "Show runs" key) takes at the right edge of the window, in px. */
	get reserved(): number {
		if (!this.active) return 0;

		return this.open ? this.clamp(this.width) : OPEN_KEY_ROOM;
	}

	resize(width: number) {
		this.width = this.clamp(width);
	}

	saveWidth() {
		appStorage.setItem(WIDTH_KEY, String(this.width));
	}
}

export const runsRail = new RunsRailStore();
