import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import BadgeOffMac from '#lib/components/app/badges/BadgeOffMac.svelte';

describe('BadgeOffMac (C-154)', () => {
	it('for Claude and Codex: red token, a warning triangle and the words, no amber', async () => {
		const screen = render(BadgeOffMac, { leavesMachine: true });

		await tick();
		const el = screen.getByTestId('badge-off-mac').element();

		expect(el.textContent?.trim()).toBe('sends text off this Mac');
		expect(el.className).toContain('text-destructive');
		expect(el.className).not.toMatch(/amber/);
		expect(el.querySelector('svg')).not.toBeNull();
	});
	it('for the local model: nothing is shown', async () => {
		const screen = render(BadgeOffMac, { leavesMachine: false });

		await tick();
		expect(screen.container.querySelector('[data-testid="badge-off-mac"]')).toBeNull();
	});
});
