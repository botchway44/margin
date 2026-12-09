import { SETTINGS_CHAT_SECTIONS, SETTINGS_KEYS } from '#lib/constants/index.ts';
import {
	changedKeys,
	EXPLICIT_SAVE_KEYS,
	isExplicitKey,
	prepareConfigUpdate
} from '#lib/utils/settings-save.ts';
import { describe, expect, it } from 'vitest';

const fields = SETTINGS_CHAT_SECTIONS.flatMap((section) => section.fields ?? []);

describe('which settings keep an explicit Save', () => {
	it('names the ones a half-typed value would break', () => {
		for (const key of [
			SETTINGS_KEYS.API_KEY,
			SETTINGS_KEYS.SYSTEM_MESSAGE,
			SETTINGS_KEYS.CUSTOM_JSON,
			SETTINGS_KEYS.CUSTOM_CSS
		]) {
			expect(isExplicitKey(key)).toBe(true);
		}
	});

	it('leaves toggles, selects, numbers and the other prompts to autosave', () => {
		for (const key of [
			SETTINGS_KEYS.THEME,
			SETTINGS_KEYS.SEND_ON_ENTER,
			SETTINGS_KEYS.PDF_DPI,
			SETTINGS_KEYS.TITLE_GENERATION_PROMPT
		]) {
			expect(isExplicitKey(key)).toBe(false);
		}
	});

	it('only lists keys that are real settings', () => {
		const known = new Set(fields.map((field) => field.key));

		for (const key of EXPLICIT_SAVE_KEYS) expect(known.has(key)).toBe(true);
	});
});

describe('prepareConfigUpdate', () => {
	it('passes a checkbox through as it is', () => {
		expect(prepareConfigUpdate(SETTINGS_KEYS.SEND_ON_ENTER, true, fields)).toEqual({
			ok: true,
			updates: { [SETTINGS_KEYS.SEND_ON_ENTER]: true }
		});
	});

	it('turns a number typed as text into a number and keeps it inside its limits', () => {
		const result = prepareConfigUpdate(SETTINGS_KEYS.PDF_DPI, '0', fields);

		expect(result.ok).toBe(true);

		if (result.ok) expect(result.updates[SETTINGS_KEYS.PDF_DPI]).toBeGreaterThanOrEqual(1);
	});

	it('refuses text where a number is needed, saying which setting', () => {
		const result = prepareConfigUpdate(SETTINGS_KEYS.PDF_DPI, 'abc', fields);

		expect(result.ok).toBe(false);

		if (!result.ok) expect(result.message).toMatch(/needs a number/);
	});

	it('refuses custom JSON that does not parse, and accepts one that does', () => {
		const bad = prepareConfigUpdate(SETTINGS_KEYS.CUSTOM_JSON, '{oops', fields);

		expect(bad.ok).toBe(false);
		expect(prepareConfigUpdate(SETTINGS_KEYS.CUSTOM_JSON, '{"a":1}', fields).ok).toBe(true);
		expect(prepareConfigUpdate(SETTINGS_KEYS.CUSTOM_JSON, '', fields).ok).toBe(true);
	});

	it('turns the hub on and Models on with Discover, and the hub off with it', () => {
		const on = prepareConfigUpdate(SETTINGS_KEYS.ENABLE_DISCOVER_MODELS, true, fields);
		const off = prepareConfigUpdate(SETTINGS_KEYS.ENABLE_DISCOVER_MODELS, false, fields);

		expect(on.ok && on.updates[SETTINGS_KEYS.USE_HUGGING_FACE_HUB]).toBe(true);
		expect(on.ok && on.updates[SETTINGS_KEYS.SHOW_MODELS_MANAGER]).toBe(true);
		expect(off.ok && off.updates[SETTINGS_KEYS.USE_HUGGING_FACE_HUB]).toBe(false);
		expect(off.ok && SETTINGS_KEYS.SHOW_MODELS_MANAGER in off.updates).toBe(false);
	});
});

describe('changedKeys (what the unsaved bar counts)', () => {
	it('is empty when the draft equals the saved config, numbers compared as text', () => {
		expect(changedKeys({ a: 1, b: '' }, { a: '1', b: undefined }, ['a', 'b'])).toEqual([]);
	});

	it('lists only the explicit keys that differ', () => {
		expect(
			changedKeys({ apiKey: 'x', pdfDpi: 99 }, { apiKey: '', pdfDpi: 1 }, [SETTINGS_KEYS.API_KEY])
		).toEqual([SETTINGS_KEYS.API_KEY]);
	});
});
