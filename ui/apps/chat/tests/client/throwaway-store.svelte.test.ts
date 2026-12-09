import { STORE_URL } from '#lib/services/remote-db.ts';
import { describe, expect, it } from 'vitest';

/**
 * The throwaway store (tests/client/helpers/throwaway-store.ts) must only ever look at its own temp folder: not ~/.margin,
 * not the person's LaunchAgents, not the real Keychain.
 */
describe('the throwaway chat store', () => {
	it('keeps its paths in its own temp folder and its login item away from the real LaunchAgents', async () => {
		const response = await fetch(`${STORE_URL}/api/watcher`);

		expect(response.ok).toBe(true);

		const info = await response.json();

		expect(info.plist).toContain('margin-client-store-');
		expect(info.plist).not.toContain('/Library/LaunchAgents/app.margin.store');
		expect(info.logs).toContain('margin-client-store-');
		expect(info.label).toMatch(/^app\.margin\.test\./);
		expect(info.installed).toBe(false);
		expect(info.running).toBe(false);
	});

	it('does not offer scheduled jobs, so nothing can run on its own', async () => {
		const response = await fetch(`${STORE_URL}/api/schedule`);

		expect(response.status).not.toBe(200);
	});
});
