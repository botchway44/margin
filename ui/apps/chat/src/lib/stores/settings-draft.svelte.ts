/**
 * The unsaved edits of the settings that keep an explicit Save (utils/settings-save.ts, EXPLICIT_SAVE_KEYS).
 *
 * It lives here, not inside the Settings screen, so closing the dialog or leaving the page never loses a half-typed
 * system message: reopening Settings shows the edit and the "Unsaved changes" bar still waiting.
 */
import { changedKeys } from '#lib/utils/settings-save.ts';

class SettingsDraft {
	values = $state<Record<string, string | boolean>>({});

	/** The explicit keys whose edit differs from what is saved. */
	dirty(saved: Record<string, unknown>): string[] {
		return changedKeys({ ...saved, ...this.values }, saved);
	}

	discard(): void {
		this.values = {};
	}

	edit(key: string, value: string | boolean): void {
		this.values[key] = value;
	}
}

export const settingsDraft = new SettingsDraft();
