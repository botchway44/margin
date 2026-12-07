import { describe, expect, it } from 'vitest';
import { createNavHistory, type NavLike } from '../../src/lib/utils/nav-history.ts';

/** A stand-in for the browser's Navigation API: a list of entries and a cursor, like the real one. */
function fakeNav(): NavLike & { push: () => void; replace: () => void; fire: () => void } {
	let index = 0;
	let length = 1;
	const listeners = new Set<() => void>();
	const fire = () => listeners.forEach((l) => l());
	return {
		get canGoBack() { return index > 0; },
		get canGoForward() { return index < length - 1; },
		back() { index -= 1; fire(); },
		forward() { index += 1; fire(); },
		addEventListener: (_t, l) => void listeners.add(l),
		removeEventListener: (_t, l) => void listeners.delete(l),
		push() { index += 1; length = index + 1; fire(); },
		replace() { fire(); },
		fire
	};
}

describe('nav history', () => {
	it('has nothing to go back or forward to at the start', () => {
		const h = createNavHistory(fakeNav());
		expect(h.canGoBack).toBe(false);
		expect(h.canGoForward).toBe(false);
	});

	it('enables Back after a page is opened, and Forward after going back', () => {
		const nav = fakeNav();
		const h = createNavHistory(nav);
		nav.push();
		expect(h.canGoBack).toBe(true);
		expect(h.canGoForward).toBe(false);
		h.back();
		expect(h.canGoBack).toBe(false);
		expect(h.canGoForward).toBe(true);
		h.forward();
		expect(h.canGoBack).toBe(true);
		expect(h.canGoForward).toBe(false);
	});

	it('does nothing (and does not throw) when there is nowhere to go', () => {
		const h = createNavHistory(fakeNav());
		h.back();
		h.forward();
		expect(h.canGoBack).toBe(false);
	});

	it('a replaced entry does not enable Back', () => {
		const nav = fakeNav();
		const h = createNavHistory(nav);
		nav.replace();
		expect(h.canGoBack).toBe(false);
	});

	it('a new page after going back drops Forward', () => {
		const nav = fakeNav();
		const h = createNavHistory(nav);
		nav.push();
		h.back();
		nav.push();
		expect(h.canGoForward).toBe(false);
		expect(h.canGoBack).toBe(true);
	});

	it('without a Navigation API both stay disabled', () => {
		const h = createNavHistory(undefined);
		expect(h.canGoBack).toBe(false);
		expect(h.canGoForward).toBe(false);
		h.back();
	});

	it('stops listening when destroyed', () => {
		const nav = fakeNav();
		const h = createNavHistory(nav);
		h.destroy();
		nav.push();
		expect(h.canGoBack).toBe(false);
	});
});
