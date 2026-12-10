import '../../src/app.css';
import { tick } from 'svelte';
import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import HomeNeedsYou from './components/HomeNeedsYouHarness.svelte';
import type { UpdateItem } from '#lib/services/updates.service.ts';
import { laterUntil } from '#lib/utils/needs-you.ts';

// a plain function, not a vi.fn: the spy would add a handler of its own to a rejected promise, which the run reports as unhandled
const store = vi.hoisted(() => ({ calls: [] as [string, string, number | undefined][], fail: false }));

vi.mock('#lib/services/updates.service.ts', () => ({
	handleUpdate: async (id: string, how: string, until?: number) => {
		store.calls.push([id, how, until]);

		if (store.fail) throw new Error('The chat store did not answer.');

		return {};
	}
}));

// C-204: Home's "Needs you" row. The real flow is the desktop e2e (slice N8).
const item = (n: number): UpdateItem => ({ body: `Body ${n}`, id: `u${n}`, job: 'j-1', jobName: 'Email check', kind: 'alert', read: false, time: 1000 + n, title: `Urgent ${n}`, urgent: true });
const listing = (count: number, total = count) => ({ items: Array.from({ length: count }, (_, n) => item(n + 1)), total });

async function show(needs: ReturnType<typeof listing> | null, props: { onchanged?: () => void; onfail?: (text: string) => void; onmore?: () => void; onopen?: (i: UpdateItem) => void } = {}) {
	const callbacks = { onchanged: vi.fn(), onfail: vi.fn(), onmore: vi.fn(), onopen: vi.fn(), ...props };
	const screen = render(HomeNeedsYou, { needs, ...callbacks });

	await tick();

	return { callbacks, screen };
}

beforeEach(() => {
	store.calls = [];
	store.fail = false;
});

describe('Home Needs you row', () => {
	it('shows nothing at all when there is nothing urgent, or the store is older', async () => {
		for (const needs of [null, listing(0)]) {
			const { screen } = await show(needs);

			expect(screen.getByTestId('home-needs-you').query()).toBeNull();
		}
	});

	it('three items: three cards and no more link', async () => {
		const { screen } = await show(listing(3));

		expect(screen.getByTestId('needs-card').elements()).toHaveLength(3);
		expect(screen.getByTestId('needs-more').query()).toBeNull();
	});

	it('five in all: the newest three and "+2 more" that goes to the full list', async () => {
		const { callbacks, screen } = await show(listing(3, 5));

		expect(screen.getByTestId('needs-card').elements()).toHaveLength(3);
		expect(screen.getByTestId('needs-more').element().textContent).toContain('+2 more');
		await screen.getByTestId('needs-more').click();
		expect(callbacks.onmore).toHaveBeenCalledOnce();
	});

	it('Done handles that update once as done, then asks Home to refresh', async () => {
		const { callbacks, screen } = await show(listing(2));

		await screen.getByTestId('needs-done').first().click();
		await vi.waitFor(() => expect(callbacks.onchanged).toHaveBeenCalledOnce());
		expect(store.calls).toEqual([['u1', 'done', undefined]]);
	});

	it('Later sends the time from laterUntil(now): a future epoch second', async () => {
		const { screen } = await show(listing(1));
		const before = Math.floor(Date.now() / 1000);

		await screen.getByTestId('needs-later').first().click();
		await vi.waitFor(() => expect(store.calls).toHaveLength(1));

		const [id, how, until] = store.calls[0];

		expect([id, how]).toEqual(['u1', 'later']);
		expect(until).toBeGreaterThan(before);
		expect(until).toBe(laterUntil(new Date()));
	});

	it('Open hands the item to Home (which marks it opened and navigates)', async () => {
		const { callbacks, screen } = await show(listing(1));

		await screen.getByTestId('needs-open').first().click();
		expect(callbacks.onopen).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }));
		expect(store.calls).toEqual([]);
	});

	it('a failed Done keeps the card and says why in plain words', async () => {
		store.fail = true;

		const { callbacks, screen } = await show(listing(1));

		await screen.getByTestId('needs-done').first().click();
		await vi.waitFor(() => expect(callbacks.onfail).toHaveBeenCalled());
		expect(vi.mocked(callbacks.onfail).mock.calls[0][0]).toContain('Could not mark it done');
		expect(callbacks.onchanged).not.toHaveBeenCalled();
		expect(screen.getByTestId('needs-card').elements()).toHaveLength(1);
	});

	it('every button is at least 44 px tall and wide on a phone', async () => {
		await page.viewport(390, 844);

		const { screen } = await show(listing(3, 5));

		for (const id of ['needs-open', 'needs-done', 'needs-later', 'needs-more'])
			for (const el of screen.getByTestId(id).elements()) {
				const box = el.getBoundingClientRect();

				expect(box.height, id).toBeGreaterThanOrEqual(44);
				expect(box.width, id).toBeGreaterThanOrEqual(44);
			}

		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	});
});
