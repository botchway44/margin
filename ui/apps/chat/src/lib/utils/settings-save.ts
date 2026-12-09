/**
 * How a settings change is checked and which settings are saved at once.
 *
 * The rule (AGENTS.md, "Settings save themselves"): a change is saved the moment it is made. The few settings where
 * a half-typed value would break something keep an explicit Save, shown as the sticky "Unsaved changes" bar.
 * ONE place checks and shapes a value (prepareConfigUpdate), so the desktop dialog, the settings page and the phone
 * sheet cannot disagree about what is valid.
 */
import { NUMERIC_FIELDS, POSITIVE_INTEGER_FIELDS, SETTINGS_KEYS } from '#lib/constants/index.ts';
import { SETTINGS_SHEET_TEXT } from '#lib/constants/sheet.constants.ts';

/**
 * Settings that keep an explicit Save, and why:
 * - apiKey: every request is signed with it, so a half-typed key makes the next chat fail with "unauthorised".
 * - systemMessage: it is sent at the start of every chat; a half-written one changes every answer.
 * - customJson: sent to the server with each request; invalid until the last bracket is typed.
 * - customCss: injected into the page as it is; half-typed CSS restyles (or hides) the screen being edited.
 */
export const EXPLICIT_SAVE_KEYS: readonly string[] = [
	SETTINGS_KEYS.API_KEY,
	SETTINGS_KEYS.SYSTEM_MESSAGE,
	SETTINGS_KEYS.CUSTOM_JSON,
	SETTINGS_KEYS.CUSTOM_CSS
];

export function isExplicitKey(key: string): boolean {
	return EXPLICIT_SAVE_KEYS.includes(key);
}

type SettingValue = string | number | boolean;

export type PreparedUpdate =
	| { ok: true; updates: Record<string, SettingValue> }
	| { ok: false; message: string };

/** Checks one change and returns every key it writes (numbers as numbers and kept in range, Discover with the hub). */
export function prepareConfigUpdate(
	key: string,
	value: string | boolean,
	fields: readonly SettingsFieldConfig[]
): PreparedUpdate {
	const updates: Record<string, SettingValue> = { [key]: value };
	const field = fields.find((entry) => entry.key === key);

	if (key === SETTINGS_KEYS.CUSTOM_JSON && typeof value === 'string' && value.trim()) {
		try {
			JSON.parse(value);
		} catch {
			return { message: SETTINGS_SHEET_TEXT.CUSTOM_JSON_INVALID, ok: false };
		}
	}

	if (NUMERIC_FIELDS.includes(key) && value !== '') {
		const numeric = Number(value);

		if (isNaN(numeric)) {
			return { message: SETTINGS_SHEET_TEXT.NEEDS_NUMBER(field?.label ?? key), ok: false };
		}

		updates[key] = POSITIVE_INTEGER_FIELDS.includes(key)
			? Math.max(
					field?.min ?? 1,
					Math.min(field?.max ?? Number.POSITIVE_INFINITY, Math.round(numeric))
				)
			: numeric;
	}

	// discover needs the hub metadata reads and opens from the Models page: checking it turns both on,
	// unchecking it turns the hub off (Models stays, it is useful without Discover)
	if (key === SETTINGS_KEYS.ENABLE_DISCOVER_MODELS) {
		updates[SETTINGS_KEYS.USE_HUGGING_FACE_HUB] = value === true;

		if (value === true) updates[SETTINGS_KEYS.SHOW_MODELS_MANAGER] = true;
	}

	return { ok: true, updates };
}

/** Of `keys`, those whose draft differs from the saved value (inputs hand numbers back as text, so compare as text). */
export function changedKeys(
	draft: Record<string, unknown>,
	saved: Record<string, unknown>,
	keys: readonly string[] = EXPLICIT_SAVE_KEYS
): string[] {
	return keys.filter((key) => String(draft[key] ?? '') !== String(saved[key] ?? ''));
}
