import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A sidebar row's count sits at the FAR RIGHT of its row, in the same slot as the shortcut hint, in flow (2026-12-09: the count floated mid-row,
 * then a badge on the bell floated over the row above: "the badge-on-the-bell did NOT work"). The shortcut is hidden while a count shows and
 * takes the count's place on hover or keyboard focus, in the same grid cell, so nothing moves. `desktop/test/nav-badge.mjs` is the e2e with the geometry.
 */
const source = readFileSync(join(import.meta.dirname, '../../src/lib/components/app/navigation/SidebarNavigation/SidebarNavigationActions.svelte'), 'utf8');
const start = source.lastIndexOf('<span', source.indexOf('data-testid="row-slot"'));
const slot = source.slice(start, source.indexOf('</span>', source.indexOf('KeyboardShortcutInfo', start)));
const badge = slot.slice(slot.indexOf('<CountBadge'), slot.indexOf('/>', slot.indexOf('<CountBadge')));
const shortcut = slot.slice(slot.indexOf('<KeyboardShortcutInfo'));

describe('a sidebar row count', () => {
	it('is rendered in the row\'s right slot, after the label, and nowhere else', () => {
		expect(source.match(/<CountBadge/g)?.length).toBe(1);
		expect(start).toBeGreaterThan(source.indexOf('{#if showIcons}'));
		expect(slot).toMatch(/inline-grid/);
	});

	it('is in flow: no absolute or fixed positioning, no negative offsets, solid fill', () => {
		expect(badge).not.toMatch(/\b(absolute|fixed|relative)\b/);
		expect(badge).not.toMatch(/-(top|bottom|left|right)-/);
		expect(badge).not.toMatch(/bg-[a-z-]+\/\d+/);
	});

	it('shares one cell with the shortcut, which is hidden while a count shows and returns on hover and focus', () => {
		expect(badge).toMatch(/col-start-1 row-start-1/);
		expect(shortcut).toMatch(/col-start-1 row-start-1/);
		expect(shortcut).toMatch(/visible=\{count === 0\}/);
		expect(shortcut).toMatch(/group-hover\/row:opacity-100/);
		expect(shortcut).toMatch(/group-focus-visible\/row:opacity-100/);
		expect(badge).toMatch(/group-hover\/row:opacity-0/);
		expect(badge).toMatch(/group-focus-visible\/row:opacity-0/);
		expect(source).toMatch(/group\/row/);
	});

	it('comes from one function, so another row with a count joins the same slot', () => {
		expect(source).toMatch(/function countOf\(item: DesktopIconStripItem\): number/);
	});
});
