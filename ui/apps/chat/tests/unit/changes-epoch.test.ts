// The "Acting as you" level changing must move changesEpoch (through refresh(), as the real store does), because a chat's "Allow for this chat" is kept only while the level is the same.
import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
import type { PermissionSetting, StoredPermissions } from '#lib/utils/connector-permissions.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const held = vi.hoisted(() => ({ level: 'allow' as 'allow' | 'ask' | 'blocked' }));

vi.mock('#lib/services/connector-permissions.service.ts', async (original) => ({
	...(await original<object>()),
	getStoredPermissions: async (): Promise<StoredPermissions> => ({
		connectors: { signed_in_browser: { defaults: 'strict', groups: { changes: held.level, reads: 'allow' }, known: {}, tools: {} } },
		damaged: false
	})
}));

const setLevel = async (level: PermissionSetting) => {
	held.level = level;
	await connectorPermissions.refresh();
};

describe('changesEpoch', () => {
	beforeEach(async () => {
		await setLevel('allow');
	});

	it('goes up when the Acting as you level changes, and only then', async () => {
		const start = connectorPermissions.changesEpoch;

		await setLevel('allow');

		expect(connectorPermissions.changesEpoch).toBe(start);

		await setLevel('ask');

		expect(connectorPermissions.changesEpoch).toBe(start + 1);

		await setLevel('allow');

		expect(connectorPermissions.changesEpoch).toBe(start + 2);
	});
});
