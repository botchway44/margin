import {
	OWN_MAC_DEFAULT,
	OWN_MAC_SETTINGS,
	OWN_MAC_SWITCHES,
	OWN_MAC_TEXT,
	OWN_MAC_THIRD_PARTY_DEFAULT,
	SETTING_CONFIG_DEFAULT,
	SETTINGS_KEYS
} from '#lib/constants/index.ts';
import { fenceModelText } from '#lib/utils/fence-words.ts';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const STORE = new URL('../../../../../store/src/chatstore/local_access.py', import.meta.url);

describe('This is my own Mac (C-422)', () => {
	it('pins the default: OFF for a new install (C-510), one constant', () => {
		expect(OWN_MAC_DEFAULT).toBe(false);

		for (const entry of OWN_MAC_SETTINGS.filter(
			(e) =>
				e.key !== SETTINGS_KEYS.OWN_MAC_NOTE_SEEN &&
				e.key !== SETTINGS_KEYS.OWN_MAC_THIRD_PARTY_FRAMES
		)) {
			expect(SETTING_CONFIG_DEFAULT[entry.key]).toBe(OWN_MAC_DEFAULT);
		}

		// the seventh switch is its own constant and defaults OFF, in the page and in the store
		expect(OWN_MAC_THIRD_PARTY_DEFAULT).toBe(false);
		expect(SETTING_CONFIG_DEFAULT[SETTINGS_KEYS.OWN_MAC_THIRD_PARTY_FRAMES]).toBe(false);

		expect(SETTING_CONFIG_DEFAULT[SETTINGS_KEYS.OWN_MAC_NOTE_SEEN]).toBe(false);
	});

	it('is the same constant and the same keys as the store reads', () => {
		const python = readFileSync(STORE, 'utf8');

		expect(python).toContain(`OWN_MAC_DEFAULT = ${OWN_MAC_DEFAULT ? 'True' : 'False'}`);
		expect(python).toContain(
			`THIRD_PARTY_FRAMES_DEFAULT = ${OWN_MAC_THIRD_PARTY_DEFAULT ? 'True' : 'False'}`
		);

		const keys = /KEYS = \(([^)]*)\)/
			.exec(python)?.[1]
			.match(/"(\w+)"/g)
			?.map((k) => k.replaceAll('"', ''));
		const registry = OWN_MAC_SETTINGS.filter((e) => e.key !== SETTINGS_KEYS.OWN_MAC_NOTE_SEEN).map(
			(e) => e.key
		);

		expect(new Set(keys)).toEqual(new Set(registry));
	});

	it('shows seven switches, the seventh with its honest line', () => {
		expect(OWN_MAC_SWITCHES).toHaveLength(7);
		expect(OWN_MAC_SWITCHES[6].key).toBe(SETTINGS_KEYS.OWN_MAC_THIRD_PARTY_FRAMES);
		expect(OWN_MAC_SWITCHES[6].label).toBe('Let third-party frames load in local pages');
		expect(OWN_MAC_SWITCHES[6].line).toBe(
			'Embedded ads, widgets and sign-in frames in local pages can then reach your local servers.'
		);
	});

	it('draws every shown switch as a label and one line, with nothing standalone', () => {
		for (const entry of OWN_MAC_SWITCHES) {
			expect(entry.label.length).toBeGreaterThan(0);
			expect(entry.line.split('\n')).toHaveLength(1);
			expect(OWN_MAC_SETTINGS.some((e) => e.key === entry.key && e.standaloneField === false)).toBe(
				true
			);
		}
	});

	it('starts every switch off: a new install has none on, and the settings text says so', () => {
		for (const entry of OWN_MAC_SWITCHES) {
			expect(SETTING_CONFIG_DEFAULT[entry.key]).toBe(false);
		}

		expect(OWN_MAC_TEXT.INTRO).toMatch(/off until you turn them on/);
		expect(OWN_MAC_TEXT.INTRO).toMatch(/fetch/);
	});

	it('names the setting only when no file was refused, never for a refused file', () => {
		expect(fenceModelText(undefined)).toContain('Settings > Tools > This is my own Mac');
		expect(fenceModelText('/x')).not.toContain('This is my own Mac');
	});

	it('says which switches give up the file limits, and keeps the restart note out of the rows', () => {
		expect(OWN_MAC_TEXT.WARNING).toMatch(/sockets, starting apps and controlling other apps/);
		expect(OWN_MAC_TEXT.WARNING).not.toMatch(/approvals, file guard/);
		expect(OWN_MAC_TEXT.NOTE).toMatch(/best-effort/);

		for (const entry of OWN_MAC_SWITCHES) expect(entry.line).not.toMatch(/restarts/);

		expect(OWN_MAC_TEXT.RESTART).toMatch(/restarts/);
	});
});
