/**
 * The one live autosave every settings screen uses (desktop dialog, settings page, phone sheet), and the one way
 * the explicit-Save settings are saved or thrown away. See stores/settings-autosave.svelte.ts and AGENTS.md.
 */
import { SETTINGS_CHAT_SECTIONS, SETTINGS_KEYS } from '#lib/constants/index.ts';
import { appStorage } from '#lib/services/app-storage.ts';
import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
import { createSettingsAutosave } from '#lib/stores/settings-autosave.svelte.ts';
import { settingsDraft } from '#lib/stores/settings-draft.svelte.ts';

const fields = SETTINGS_CHAT_SECTIONS.flatMap((section) => section.fields ?? []);

export const settingsSave = createSettingsAutosave({
	apply: (updates) => {
		settingsStore.updateMultipleConfig(updates);

		// the colour mode is applied by the settings store's own theme path (AGENTS.md, one source for theme)
		if (SETTINGS_KEYS.THEME in updates) settingsStore.updateTheme(String(updates[SETTINGS_KEYS.THEME]));
	},
	fields,
	labelOf: (key) => fields.find((field) => field.key === key)?.label ?? key,
	retry: () => appStorage.retryFailed(),
	settle: () => appStorage.settled()
});

/** Saves every explicit-Save edit; stops at the first one that is refused or not kept. True when all were saved. */
export async function saveDraft(): Promise<boolean> {
	for (const key of settingsDraft.dirty(settingsStore.config)) {
		const value = settingsDraft.values[key];

		if (value === undefined) continue;

		await settingsSave.change(key, value);

		if (settingsSave.status === 'failed') return false;
	}

	settingsDraft.discard();

	return true;
}
