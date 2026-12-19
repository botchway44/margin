// A permissions file written by main (before reading was its own level) must never make anything of the signed-in browser MORE permissive.
// The store writes the answers (store/tests/vectors/signed-in-upgrade-vectors.json, kept equal to its own output by a store test) and this reads them
// the way a chat does.
import vectors from '../../../../../store/tests/vectors/signed-in-upgrade-vectors.json';
import { effectiveSetting, parseStored, type PermissionSetting } from '#lib/utils/connector-permissions.ts';
import { SIGNED_IN_SOURCE } from '#lib/utils/signed-in-access.ts';
import { describe, expect, it } from 'vitest';

const RANK: Record<PermissionSetting, number> = { allow: 2, ask: 1, blocked: 0 };
const asSetting = (value: string): PermissionSetting => (value === 'allow' || value === 'blocked' ? value : 'ask');

describe('upgrading from a main-era permissions file', () => {
	for (const [name, vector] of Object.entries(vectors)) {
		it(`${name}: no tool is more permissive for a chat than it was`, () => {
			const stored = parseStored(vector.overview);

			for (const [tool, before] of Object.entries(vector.before)) {
				// the chat asks about browser_screenshot and browser_tabs as reads (the store does not list them)
				expect(RANK[effectiveSetting(stored, SIGNED_IN_SOURCE, tool, 'reads', true)], tool).toBeLessThanOrEqual(RANK[asSetting(before)]);
			}
		});
	}

	it('with no entry at all, a strict source asks for everything (reading included); an ordinary one allows reads', () => {
		const empty = parseStored({ connectors: {}, damaged: false });

		expect(effectiveSetting(empty, SIGNED_IN_SOURCE, 'browser_screenshot', 'reads', true)).toBe('ask');
		expect(effectiveSetting(empty, SIGNED_IN_SOURCE, 'browser_tabs', 'reads', true)).toBe('ask');
		expect(effectiveSetting(empty, 'mcp-x', 'read_thing', 'reads')).toBe('allow');
	});
});
