import {
	setConfigValue,
	getConfigValue,
	configToParameterRecord,
	isSettingShownOn,
} from '#lib/utils/config-helpers.ts';
import { SettingsPlatform } from '#lib/enums/settings.enums.ts';
import { describe, expect, it } from 'vitest';

describe('setConfigValue', () => {
	it('sets an existing key on the config object', () => {
		const config = { name: 'original', count: 1 };

		setConfigValue(config, 'name', 'updated');
		expect(config.name).toBe('updated');
	});

	it('does not set a key that does not exist on the config', () => {
		const config = { name: 'original' };

		setConfigValue(config, 'missing', 'value');
		expect((config as Record<string, unknown>)['missing']).toBeUndefined();
	});
});

describe('getConfigValue', () => {
	it('returns the value for an existing key', () => {
		const config = { threshold: 42, label: 'hello' };

		expect(getConfigValue(config, 'threshold')).toBe(42);
		expect(getConfigValue(config, 'label')).toBe('hello');
	});

	it('returns undefined for a non-existent key', () => {
		const config = { a: 1 };

		expect(getConfigValue(config, 'nonexistent')).toBeUndefined();
	});
});

describe('configToParameterRecord', () => {
	it('includes only keys that exist and have defined values', () => {
		const config = { a: 1, b: 'two', c: true };

		const result = configToParameterRecord(config, ['a', 'b', 'missing']);
		expect(result).toEqual({ a: 1, b: 'two' });
	});

	it('returns an empty record when keys array is empty', () => {
		const config = { x: 10 };

		expect(configToParameterRecord(config, [])).toEqual({});
	});

	it('skips keys whose value is undefined', () => {
		const config = { present: 'yes', absent: undefined };

		const result = configToParameterRecord(config, ['present', 'absent']);
		expect(result).toEqual({ present: 'yes' });
	});
});

describe('isSettingShownOn', () => {
	it('returns true when field has no platform restriction', () => {
		expect(isSettingShownOn({}, false)).toBe(true);
		expect(isSettingShownOn({}, true)).toBe(true);
	});

	it('returns true for DESKTOP platform only when not mobile', () => {
		const field = { platform: SettingsPlatform.DESKTOP };

		expect(isSettingShownOn(field, false)).toBe(true);
		expect(isSettingShownOn(field, true)).toBe(false);
	});

	it('returns true for MOBILE platform only when mobile', () => {
		const field = { platform: SettingsPlatform.MOBILE };

		expect(isSettingShownOn(field, true)).toBe(true);
		expect(isSettingShownOn(field, false)).toBe(false);
	});
});
