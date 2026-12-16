/**
 * The side panel's strip menus: + (something new), the views button (Files, Tasks, Context, Logs, Runs) and, in a narrow window, the list of tabs. One is open at a time. They FLOAT over the page under the strip (nothing is pushed);
 * the live page is a native view above the chat page, so while one is open it is shown as a still picture (utils/menu-still.ts, docs/plans/panel-tabs.md 2).
 */
export type PanelMenuName = 'new' | 'views' | 'tabs';

class PanelMenu {
	open = $state<PanelMenuName | null>(null);
	/** counted up when the pointer or the keyboard reaches a button that opens a menu: the live page takes its still picture now, so the menu has it the moment it opens (utils/menu-still.ts `prepare`) */
	soon = $state(0);

	expect() {
		this.soon++;
	}

	set(name: PanelMenuName | null) {
		if (name === this.open) return;

		this.open = name;
	}

	toggle(name: PanelMenuName) {
		this.set(this.open === name ? null : name);
	}
}

export const panelMenu = new PanelMenu();
