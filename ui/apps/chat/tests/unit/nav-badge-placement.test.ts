import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A sidebar row's count is a badge on its icon, never a flex child between the label and the shortcut hint (it floated mid-row;
 * 2026-12-09: "it must be far right or a badge on the icon"). `desktop/test/nav-badge.mjs` is the e2e with the geometry.
 */
const source = readFileSync(join(import.meta.dirname, '../../src/lib/components/app/navigation/SidebarNavigation/SidebarNavigationActions.svelte'), 'utf8');

describe('the Updates count in the sidebar row', () => {
	it('is rendered once, inside the icon wrapper and before the label', () => {
		const badge = source.indexOf('data-testid="updates-badge"');
		const wrapper = source.indexOf('relative inline-flex');
		const label = source.indexOf('{#if showIcons}', wrapper);

		expect(source.match(/data-testid="updates-badge"/g)?.length).toBe(1);
		expect(wrapper).toBeGreaterThan(-1);
		expect(badge).toBeGreaterThan(wrapper);
		expect(badge).toBeLessThan(label);
	});

	it('is positioned on the icon corner with a solid fill', () => {
		const start = source.lastIndexOf('<CountBadge', source.indexOf('data-testid="updates-badge"'));
		const tag = source.slice(start, source.indexOf('/>', start));

		expect(tag).toMatch(/\babsolute\b/);
		expect(tag).not.toMatch(/bg-[a-z-]+\/\d+/);
	});
});
