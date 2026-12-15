/**
 * The side panel's strip menus: + (something new), the views button (Files, Tasks, Context, Logs, Runs) and, in a narrow window, the list of tabs. One is open at a time. They open INSIDE the panel and push everything
 * below them down, because the live page is a native view above the chat page and a floating menu would be hidden behind it (docs/plans/panel-tabs.md 2).
 * `rev` goes up whenever one opens or closes: the live page places itself again at once, so it never lies over a menu.
 */
export type PanelMenuName = 'new' | 'views' | 'tabs';

class PanelMenu {
	open = $state<PanelMenuName | null>(null);
	rev = $state(0);

	set(name: PanelMenuName | null) {
		if (name === this.open) return;

		this.open = name;
		this.rev++;
	}

	toggle(name: PanelMenuName) {
		this.set(this.open === name ? null : name);
	}
}

export const panelMenu = new PanelMenu();
