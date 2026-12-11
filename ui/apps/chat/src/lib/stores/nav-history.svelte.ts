/** The title bar's Back and Forward keys, and Cmd+[ / Cmd+]: whether there is a page to go back or forward to. */
import { createNavHistory, type NavHistory } from '#lib/utils/nav-history.ts';

class NavHistoryStore {
	canGoBack = $state(false);
	canGoForward = $state(false);
	#history: NavHistory | undefined;

	back() { this.#history?.back(); }

	forward() { this.#history?.forward(); }
	start() {
		if (this.#history || typeof window === 'undefined') return;

		this.#history = createNavHistory(window.navigation, () => this.#mirror());
		this.#mirror();
	}

	#mirror() {
		this.canGoBack = this.#history?.canGoBack ?? false;
		this.canGoForward = this.#history?.canGoForward ?? false;
	}
}

export const navHistory = new NavHistoryStore();
