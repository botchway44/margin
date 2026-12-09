import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import CountBadge from '#lib/components/app/badges/CountBadge.svelte';

describe('CountBadge', () => {
	it('shows the number, 99+ past the cap, and the label for screen readers', async () => {
		const screen = render(CountBadge, { count: 5, label: '5 unread', 'data-testid': 'b' });

		await tick();
		const el = screen.getByTestId('b').element();

		expect(el.textContent).toBe('5');
		expect(el.getAttribute('aria-label')).toBe('5 unread');

		const big = render(CountBadge, { count: 250, 'data-testid': 'big' });

		await tick();
		expect(big.getByTestId('big').element().textContent).toBe('99+');
	});

	it('default is primary filled, quiet is muted, and neither is red', async () => {
		const a = render(CountBadge, { count: 1, 'data-testid': 'a' });
		const q = render(CountBadge, { count: 1, tone: 'quiet', 'data-testid': 'q' });

		await tick();
		const ca = a.getByTestId('a').element();
		const cq = q.getByTestId('q').element();

		expect(ca.getAttribute('data-tone')).toBe('default');
		expect(cq.getAttribute('data-tone')).toBe('quiet');
		expect(ca.className).toContain('bg-primary');
		expect(cq.className).toContain('bg-muted');
		expect(ca.className + cq.className).not.toContain('destructive');
	});

	it('carries the fixed height, minimum width and tabular digits that stop it jumping (real geometry is checked in desktop/test/home-polish.mjs)', async () => {
		const screen = render(CountBadge, { count: 7, 'data-testid': 'one' });

		await tick();
		const cls = screen.getByTestId('one').element().className;

		for (const token of ['h-5', 'min-w-5', 'tabular-nums', 'rounded-full']) expect(cls).toContain(token);
	});
});
