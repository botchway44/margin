import { appStorage } from '#lib/services/app-storage.ts';
import { CONFIG_LOCALSTORAGE_KEY, USER_OVERRIDES_LOCALSTORAGE_KEY } from '#lib/constants/index.ts';
import { browser } from '$app/env';

export const KEEP_MAIL_PREF_KEY = 'Margin.keepMailOutOfNotebook';
/** The chat store reads this one key on its own (store/src/chatstore/hybrid_config.py): "1" turns search by meaning on, anything else is off. */
export const HYBRID_SEARCH_PREF_KEY = 'Margin.hybridSearch';

/**
 * SettingsService - localStorage persistence layer for settings
 *
 * Stateless read/write of the settings config and user-override keys. Business
 * logic (default merging, mobile defaults, theme migration) stays in the store.
 *
 * **Architecture & Relationships:**
 * - **settingsStore**: Primary consumer - loads config on init and persists on change
 *
 * @see settingsStore in stores/settings/index.svelte.ts - reactive state + business logic
 */
export class SettingsService {
	/**
	 * Read the raw config and user overrides from localStorage.
	 * @returns Parsed values, or empty defaults when nothing is stored or parsing fails.
	 */
	static loadConfig(): {
		config: Record<string, unknown>;
		userOverrides: string[];
		isFirstVisit: boolean;
	} {
		if (!browser) {
			return { config: {}, isFirstVisit: false, userOverrides: [] };
		}

		try {
			const storedConfigRaw = appStorage.getItem(CONFIG_LOCALSTORAGE_KEY);
			const parsed: unknown = JSON.parse(storedConfigRaw || '{}');
			// nothing stored, an empty string, or anything that is not a settings object (null, a list, a number, text) is a first visit:
			// the defaults apply, never a level an older install kept
			const isSettingsObject =
				typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
			const isFirstVisit = !storedConfigRaw || !isSettingsObject;
			const config = (isSettingsObject ? parsed : {}) as Record<string, unknown>;
			const userOverrides = JSON.parse(
				appStorage.getItem(USER_OVERRIDES_LOCALSTORAGE_KEY) || '[]'
			) as string[];

			return { config, isFirstVisit, userOverrides };
		} catch (error) {
			console.warn('Failed to parse config from localStorage, using defaults:', error);

			// settings that cannot be read are a first visit: the defaults apply, never a level an older install kept
			return { config: {}, isFirstVisit: true, userOverrides: [] };
		}
	}

	/**
	 * Migrate the legacy un-namespaced "theme" localStorage key.
	 * Returns the legacy theme value (and removes the key) when present, else null.
	 */
	static migrateLegacyTheme(): string | null {
		if (!browser) return null;

		const legacyTheme = appStorage.getItem('theme');

		if (legacyTheme) {
			appStorage.removeItem('theme');

			return legacyTheme;
		}

		return null;
	}

	/**
	 * Persist the config and user overrides to localStorage.
	 */
	static saveConfig(config: Record<string, unknown>, userOverrides: string[]): void {
		if (!browser) return;

		try {
			appStorage.setItem(CONFIG_LOCALSTORAGE_KEY, JSON.stringify(config));
			// the store reads this one key on its own (notebook.py), so it is also written by itself: '0' turns the rule off
			appStorage.setItem(KEEP_MAIL_PREF_KEY, config.keepMailOutOfNotebook === false ? '0' : '1');
			appStorage.setItem(HYBRID_SEARCH_PREF_KEY, config.hybridSearch === true ? '1' : '0'); // default OFF: only a saved true turns it on
			appStorage.setItem(USER_OVERRIDES_LOCALSTORAGE_KEY, JSON.stringify(userOverrides));
		} catch (error) {
			console.error('Failed to save config to the settings file:', error);
		}
	}
}
