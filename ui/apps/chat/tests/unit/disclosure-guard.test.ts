import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Fold chevrons sit at the FAR RIGHT of the header (owner, 2026-12-08). A header built on `Collapsible.Trigger` goes through `DisclosureTrigger`, which draws the
 * one `DisclosureChevron` at the right. This guard fails when a file puts a chevron icon directly inside a bare `Collapsible.Trigger` (the tree style: arrow, then title).
 * Nothing is exempt: a nested tree keeps its indentation through the row's own padding, with the chevron at the right.
 */
const SRC = join(import.meta.dirname, '../../src');

function svelteFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);

		if (statSync(path).isDirectory()) return svelteFiles(path);

		return path.endsWith('.svelte') ? [path] : [];
	});
}

const KNOWN: string[] = [];

describe('no chevron before a title', () => {
	it('no bare Collapsible.Trigger holds a chevron or caret icon', () => {
		const bad = svelteFiles(SRC)
			.filter((file) => !KNOWN.some((k) => file.endsWith(k)))
			.filter((file) => {
				const text = readFileSync(file, 'utf8');
				const triggers = text.match(/<Collapsible\.Trigger[\s\S]*?<\/Collapsible\.Trigger>/g) ?? [];

				return triggers.some((t) => /Chevron(Down|Right|Up)|Caret(Down|Right|Up)/.test(t));
			});

		expect(bad.map((f) => f.replace(SRC, ''))).toEqual([]);
	});

	it('the chat blocks and fold headers use the one DisclosureChevron icon', () => {
		const need = ['content/CollapsibleContentBlock.svelte', 'content/CollapsibleTerminalBlock.svelte', 'misc/CollapsibleSection.svelte', 'navigation/SidebarNavigation/SidebarNavigationSectionHeading.svelte', 'home/HomeFold.svelte', 'models/ModelsManager/ModelsManagerRepoRow.svelte'];

		for (const file of need) {
			const text = readFileSync(join(SRC, 'lib/components/app', file), 'utf8');

			expect(text, file).toContain('DisclosureChevron');
			expect(text, file).not.toMatch(/Chevron(Down|Up|Right)|chevron-(down|up|right)/);
		}
	});
});
