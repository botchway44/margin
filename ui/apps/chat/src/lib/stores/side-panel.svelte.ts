/**
 * The panel on the right (like Codex and Claude desktop): files, the agent's browser and tasks open here, beside
 * the chat, instead of inside the page. Its width is dragged by its left edge; whether it is open and how wide are
 * kept with the other settings.
 */
import { appStorage } from '#lib/services/app-storage.ts';

export type SidePanelTab = 'files' | 'browser' | 'tasks' | 'logs';

const OPEN_KEY = 'LlamaUi.sidePanelOpen';
const WIDTH_KEY = 'LlamaUi.sidePanelWidth';
const TAB_KEY = 'LlamaUi.sidePanelTab';

export const SIDE_PANEL_MIN = 320;
const TABS: SidePanelTab[] = ['files', 'browser', 'tasks', 'logs'];

function storedTab(): SidePanelTab {
	const value = appStorage.getItem(TAB_KEY);

	return TABS.find((t) => t === value) ?? 'files';
}

class SidePanelStore {
	/** How many dialogs are open over the window: the live browser page (a native view) steps aside while any is. */
	covered = $state(0);
	/** the file shown in the Files tab (a path in the sandbox's /work), or null for the list */
	file = $state<string | null>(null);
	isOpen = $state(appStorage.getItem(OPEN_KEY) === '1');
	tab = $state<SidePanelTab>(storedTab());

	width = $state(Math.max(SIDE_PANEL_MIN, Number(appStorage.getItem(WIDTH_KEY)) || 440));

	close() {
		this.isOpen = false;
		appStorage.setItem(OPEN_KEY, '0');
	}

	cover() {
		this.covered += 1;
	}

	/** Set while dragging (not saved until the drag ends). */
	resize(width: number) {
		const max = typeof window === 'undefined' ? 1000 : Math.max(SIDE_PANEL_MIN, Math.min(1200, window.innerWidth * 0.7));

		this.width = Math.round(Math.min(max, Math.max(SIDE_PANEL_MIN, width)));
	}

	saveWidth() {
		appStorage.setItem(WIDTH_KEY, String(this.width));
	}

	show(tab: SidePanelTab, file: string | null = null) {
		this.tab = tab;

		if (tab === 'files') this.file = file;

		this.isOpen = true;
		appStorage.setItem(OPEN_KEY, '1');
		appStorage.setItem(TAB_KEY, tab);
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
