import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../../src/lib/${path}`, import.meta.url), 'utf8');

describe('Settings > Summaries off-Mac warning (C-154)', () => {
	it('uses the shared red badge fed by leavesMachine (true only for claude and codex in the store), and has no amber', () => {
		const tab = read('components/app/settings/SettingsChat/SettingsChatSummariesTab.svelte');

		expect(tab).toContain('<BadgeOffMac class="ml-1" leavesMachine={p.leavesMachine} />');
		expect(tab).not.toMatch(/amber/);
		expect(read('components/app/badges/BadgeOffMac.svelte')).not.toMatch(/amber/);
	});
	it('the store marks exactly claude and codex as leaving the machine', () => {
		const py = readFileSync(new URL('../../../../../store/src/chatstore/providers.py', import.meta.url), 'utf8');

		expect(py).toMatch(/Provider\("local-small", [^\n]*, False,/);
		expect(py).toMatch(/Provider\("codex", [^\n]*, True,/);
		expect(py).toMatch(/Provider\("claude", [^\n]*, True,/);
	});
});
