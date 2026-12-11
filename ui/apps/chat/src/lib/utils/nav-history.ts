/**
 * Back and Forward over the window's real history. The browser's Navigation API knows whether an entry
 * exists before or after the current one (and ignores replaced entries), so the buttons never guess.
 */
export interface NavLike {
	readonly canGoBack: boolean;
	readonly canGoForward: boolean;
	back(): unknown;
	forward(): unknown;
	addEventListener(type: 'currententrychange', listener: () => void): void;
	removeEventListener(type: 'currententrychange', listener: () => void): void;
}

export interface NavHistory {
	readonly canGoBack: boolean;
	readonly canGoForward: boolean;
	back(): void;
	forward(): void;
	destroy(): void;
}

/** `onChange` runs after every change of the enabled state, so a store can mirror it. */
export function createNavHistory(nav: NavLike | undefined, onChange: () => void = () => {}): NavHistory {
	let canGoBack = nav?.canGoBack ?? false;
	let canGoForward = nav?.canGoForward ?? false;

	const sync = () => {
		canGoBack = nav?.canGoBack ?? false;
		canGoForward = nav?.canGoForward ?? false;
		onChange();
	};

	nav?.addEventListener('currententrychange', sync);

	return {
		get canGoBack() { return canGoBack; },
		get canGoForward() { return canGoForward; },
		back() { if (nav?.canGoBack) void nav.back(); },
		forward() { if (nav?.canGoForward) void nav.forward(); },
		destroy() { nav?.removeEventListener('currententrychange', sync); }
	};
}
