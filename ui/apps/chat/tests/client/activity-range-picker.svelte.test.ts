// C-280: the calendar that picks the days of the Model activity chart. Real component in a real browser: what a person sees
// and does (taps, arrow keys, Enter, Escape), at desktop and phone width, and what the chart then asks the store for.
import ModelActivityChart from '#lib/components/app/home/ModelActivityChart.svelte';
import { shiftDay } from '#lib/utils/activity-days.ts';
import { rangePoints, rangeQuery } from '#lib/utils/activity-range.ts';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const requests: string[] = [];

beforeEach(() => {
	requests.length = 0;
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
		const url = String(input instanceof Request ? input.url : input);

		if (url.includes('/api/model/activity')) requests.push(url);

		return new Response(JSON.stringify({ gaps: [], points: [], reachable: true }), { headers: { 'content-type': 'application/json' } });
	});
});

afterEach(async () => {
	vi.restoreAllMocks();
	await page.viewport(1280, 900);
});

const today = () => new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
const label = () => document.querySelector('[data-testid="activity-range-label"]')?.textContent;
const dayButton = (day: Date) => document.querySelector<HTMLButtonElement>(`[data-testid="activity-range-day"][data-day="${day.getTime()}"]`);

/** a month step by its own click: the page behind the calendar has buttons of its own, and the e2e (desktop/test/activity-range-picker.mjs) does the real pointer clicks inside the dialog */
async function month(by: 'prev' | 'next') {
	document.querySelector<HTMLButtonElement>(`[data-testid="activity-range-${by}"]`)?.click();
	await tick();
}

async function openPicker() {
	render(ModelActivityChart, { big: true });
	await page.getByTestId('activity-range-trigger').click();
	await expect.element(page.getByTestId('activity-range-popover')).toBeVisible();
}

describe('activity range picker', () => {
	it('starts on Today (live) and opens a calendar of the last 30 days only', async () => {
		await openPicker();
		expect(label()).toBe('Today');

		// today and tomorrow share a month here unless today is the last day, so look at tomorrow where it is
		const tomorrow = shiftDay(today(), 1);

		if (tomorrow.getMonth() === today().getMonth()) expect(dayButton(tomorrow)?.disabled).toBe(true);

		expect(dayButton(today())?.disabled).toBe(false);

		// the oldest kept day is on, the day before it is off
		for (let i = 0; i < 3 && !dayButton(shiftDay(today(), -30)); i++) await month('prev');
		expect(dayButton(shiftDay(today(), -30))?.disabled).toBe(false);

		const before = dayButton(shiftDay(today(), -31));

		if (before) expect(before.disabled).toBe(true);
	});

	it('two taps choose a range, the label reads "8 Dec to 12 Dec" and the chart asks the store for exactly that window', async () => {
		await openPicker();
		const first = shiftDay(today(), -5);
		const last = shiftDay(today(), -2);

		// both days must be on the shown month: go back a month when the first day is in the previous one
		if (!dayButton(first)) await month('prev');

		dayButton(first)?.click();
		await expect.element(page.getByTestId('activity-range-hint')).toHaveTextContent('Now pick the last day, or tap the same day again to see just that day.');

		if (!dayButton(last)) await month('next');

		dayButton(last)?.click();

		await expect.element(page.getByTestId('activity-range-popover')).not.toBeInTheDocument();
		const part = (d: Date) => `${d.getDate()} ${new Intl.DateTimeFormat(undefined, { month: 'short' }).format(d)}`;

		await vi.waitFor(() => expect(label()).toBe(`${part(first)} to ${part(last)}`));
		await vi.waitFor(() => expect(requests.at(-1)).toContain(rangeQuery({ from: first, to: last }, rangePoints({ from: first, to: last }))));
	});

	it('a 30-day preset reaches today, asks up to now (not tomorrow) and no note is needed', async () => {
		await openPicker();
		await page.getByTestId('activity-range-preset').nth(2).click();

		const query = () => new URLSearchParams(requests.at(-1)?.split('?')[1] ?? '');

		await vi.waitFor(() => expect(Number(query().get('end'))).toBeLessThanOrEqual(Date.now() / 1000));
		expect(document.querySelector('[data-testid="activity-range-note"]')).toBeNull();
	});

	it('over 30 days is cut to 30 with a plain sentence, and the chart asks for 30 days', async () => {
		await openPicker();
		const oldest = shiftDay(today(), -30);

		// walk back to the month of the oldest day
		for (let i = 0; i < 3 && !dayButton(oldest); i++) await month('prev');
		dayButton(oldest)?.click();
		for (let i = 0; i < 3 && !dayButton(today()); i++) await month('next');
		dayButton(today())?.click();

		await expect.element(page.getByTestId('activity-range-note')).toHaveTextContent('You chose 31 days. The longest range is 30 days, so it starts on');
		await vi.waitFor(() => {
			const query = new URLSearchParams(requests.at(-1)?.split('?')[1] ?? '');
			const days = Number(query.get('window')) / 86400;

			expect(days).toBeGreaterThan(29);
			expect(days).toBeLessThan(30);
		});
	});

	it('keyboard: Enter opens, arrows move between days, Enter picks, Escape closes and returns focus to the button', async () => {
		render(ModelActivityChart, { big: true });
		const trigger = page.getByTestId('activity-range-trigger');

		(trigger.element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');
		await expect.element(page.getByTestId('activity-range-popover')).toBeVisible();

		// focus lands on today; Left moves to yesterday, Escape then closes
		await vi.waitFor(() => expect(document.activeElement?.getAttribute('data-day')).toBe(String(today().getTime())));
		await userEvent.keyboard('{ArrowLeft}');
		await vi.waitFor(() => expect(document.activeElement?.getAttribute('data-day')).toBe(String(shiftDay(today(), -1).getTime())));
		await userEvent.keyboard('{Enter}');
		await expect.element(page.getByTestId('activity-range-hint')).toHaveTextContent('Now pick the last day, or tap the same day again to see just that day.');
		await userEvent.keyboard('{Escape}');
		await expect.element(page.getByTestId('activity-range-popover')).not.toBeInTheDocument();
		expect(document.activeElement).toBe(trigger.element());
	});

	it('opening the calendar inside the dialog does not stop the chart from drawing (a popover is not a scrim)', async () => {
		const { modalOpen } = await import('#lib/stores/modal-open.svelte.ts');
		const stop = modalOpen.watch();

		await openPicker();
		expect(modalOpen.open).toBe(false);
		stop();
	});

	it('at 390 wide the calendar stays inside the window and nothing scrolls sideways', async () => {
		await page.viewport(390, 844);
		await openPicker();

		const popover = document.querySelector('[data-testid="activity-range-popover"]') as HTMLElement;
		const box = popover.getBoundingClientRect();

		// the 44 px tap size is measured in the real browser by desktop/test/activity-range-picker.mjs (this test frame is scaled)
		expect(box.left).toBeGreaterThanOrEqual(0);
		expect(box.right).toBeLessThanOrEqual(window.innerWidth);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	});

	it('a range that reaches today keeps moving: after the clock moves on, the refresh spreads the points over the new end and the percentage uses it', async () => {
		vi.useFakeTimers({ now: new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate(), 12), toFake: ['Date', 'setInterval', 'clearInterval'] });

		try {
			const gap = 5 * 86400;

			// the store's answer: 120 points evenly over the asked window, and 5 days of "Not recording" at its start
			(globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (input: RequestInfo | URL) => {
				const url = String(input instanceof Request ? input.url : input);
				const query = new URLSearchParams(url.split('?')[1] ?? '');
				const window = Number(query.get('window'));
				const end = Number(query.get('end')) || Date.now() / 1000;

				if (url.includes('/api/model/activity')) requests.push(url);

				const points = Array.from({ length: 120 }, (_, i) => ({ read: 1, t: end - window + Math.floor((i / 119) * window), wrote: 5 + (i % 7) }));

				return new Response(JSON.stringify({ gaps: [{ from: end - window, to: end - window + gap }], points, reachable: true }), { headers: { 'content-type': 'application/json' } });
			});

			await openPicker();
			await page.getByTestId('activity-range-preset').nth(1).click(); // 7 days, ending today
			await expect.element(page.getByTestId('model-activity-recorded')).toHaveTextContent('Recorded');

			const recorded = () => Number(/(\d+)%/.exec(document.querySelector('[data-testid="model-activity-recorded"]')?.textContent ?? '')?.[1]);
			const piled = () => (document.querySelector('[data-testid="day-chart"] path[class*="3b6fd8"]')?.getAttribute('d')?.match(/L1000 /g) ?? []).length;
			const windowOf = (url?: string) => Number(new URLSearchParams(url?.split('?')[1] ?? '').get('window'));
			const before = recorded();

			// three hours later the 30 s refresh runs
			vi.setSystemTime(Date.now() + 3 * 3600 * 1000);
			vi.advanceTimersByTime(31000);
			await vi.waitFor(() => expect(windowOf(requests.at(-1))).toBeGreaterThan(windowOf(requests.at(-2))));

			const asked = windowOf(requests.at(-1));

			await vi.waitFor(() => expect(recorded()).toBe(Math.round((1 - gap / asked) * 100)));
			expect(recorded()).not.toBe(before);
			expect(piled()).toBeLessThanOrEqual(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it('the over-30 sentence stays while a new pick is half made, and goes when that pick is abandoned', async () => {
		await openPicker();
		const oldest = shiftDay(today(), -30);

		for (let i = 0; i < 3 && !dayButton(oldest); i++) await month('prev');
		dayButton(oldest)?.click();
		for (let i = 0; i < 3 && !dayButton(today()); i++) await month('next');
		dayButton(today())?.click();
		await expect.element(page.getByTestId('activity-range-note')).toBeVisible();

		await page.getByTestId('activity-range-trigger').click();
		await expect.element(page.getByTestId('activity-range-popover')).toBeVisible();
		await vi.waitFor(() => expect(dayButton(today())).not.toBeNull());
		dayButton(shiftDay(today(), -2))?.click();
		await expect.element(page.getByTestId('activity-range-hint')).toHaveTextContent('tap the same day again to see just that day');
		expect(document.querySelector('[data-testid="activity-range-note"]')).not.toBeNull();

		await userEvent.keyboard('{Escape}');
		await expect.element(page.getByTestId('activity-range-popover')).not.toBeInTheDocument();
		expect(document.querySelector('[data-testid="activity-range-note"]')).toBeNull();
	});

	it('over several days the "Not recording" times carry their dates', async () => {
		(globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (input: RequestInfo | URL) => {
			const url = String(input instanceof Request ? input.url : input);
			const end = Number(new URLSearchParams(url.split('?')[1] ?? '').get('end')) || Date.now() / 1000;

			if (url.includes('/api/model/activity')) requests.push(url);

			return new Response(JSON.stringify({ gaps: [{ from: end - 7200, to: end - 3600 }], points: [], reachable: true }), { headers: { 'content-type': 'application/json' } });
		});
		await openPicker();
		await page.getByTestId('activity-range-preset').nth(1).click();

		const month = new Intl.DateTimeFormat(undefined, { month: 'short' }).format(new Date(Date.now() - 7200 * 1000));

		await expect.element(page.getByTestId('model-activity-gaps')).toHaveTextContent(new RegExp(`Not recording: \\d+ ${month} .* to \\d+ ${month} `));
	});
});
