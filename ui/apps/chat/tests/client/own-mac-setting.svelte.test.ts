// Settings > Tools > This is my own Mac (C-510): a new install shows every switch off with a plain line saying so, and the person can turn one on.
// State is asserted (the switch and the saved config), not page text.
import '../../src/app.css';
import SettingsChatOwnMac from '#lib/components/app/settings/SettingsChat/SettingsChatOwnMac.svelte';
import { OWN_MAC_SWITCHES, SETTINGS_KEYS } from '#lib/constants/index.ts';
import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const KEY = SETTINGS_KEYS.OWN_MAC_BROWSER_LOCAL;
const box = (key: string) =>
	document.querySelector<HTMLElement>(`[data-testid="own-mac-row-${key}"] button[role="checkbox"]`);

afterEach(() => {
	settingsStore.updateConfig(KEY, false);
});

describe('This is my own Mac setting', () => {
	it('starts with every switch off, says so, and a click turns one on', async () => {
		render(SettingsChatOwnMac);
		await tick();

		expect(document.querySelector('[data-testid="own-mac-intro"]')).not.toBeNull();

		for (const entry of OWN_MAC_SWITCHES) {
			expect(settingsStore.config[entry.key]).toBe(false);
			expect(box(entry.key)?.getAttribute('aria-checked')).toBe('false');
		}

		box(KEY)?.click();
		await vi.waitFor(() => expect(settingsStore.config[KEY]).toBe(true));
		await vi.waitFor(() => expect(box(KEY)?.getAttribute('aria-checked')).toBe('true'));
	});
});
