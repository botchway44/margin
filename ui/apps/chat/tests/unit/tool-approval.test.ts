import { SETTING_CONFIG_DEFAULT, SETTINGS_KEYS } from '#lib/constants/index.ts';
import {
	approvalPlan,
	DEFAULT_TOOL_APPROVAL,
	migrateApproval,
	normalizeApproval
} from '#lib/utils/tool-approval.ts';
import { describe, expect, it } from 'vitest';

describe('approvalPlan', () => {
	it('ask: the usual prompt inside the folder, the outside card when leaving it', () => {
		expect(approvalPlan('ask', false, false)).toBe('normal');
		expect(approvalPlan('ask', true, false)).toBe('outside-card');
	});

	it('folder: automatic inside the folder, the outside card when leaving it', () => {
		expect(approvalPlan('folder', false, false)).toBe('auto');
		expect(approvalPlan('folder', true, false)).toBe('outside-card');
	});

	it('all: automatic everywhere', () => {
		expect(approvalPlan('all', false, false)).toBe('auto');
		expect(approvalPlan('all', true, false)).toBe('auto');
	});
});

describe('normalizeApproval', () => {
	it('accepts the three levels and falls back to the default for anything else', () => {
		for (const level of ['ask', 'folder', 'all'] as const)
			expect(normalizeApproval(level)).toBe(level);

		for (const bad of [undefined, null, '', 'yes', true, 3])
			expect(normalizeApproval(bad)).toBe(DEFAULT_TOOL_APPROVAL);

		expect(DEFAULT_TOOL_APPROVAL).toBe('folder'); // a new install asks before the shell goes outside the opened folder
	});
});

describe('approvalPlan with no fence (unfencedShell)', () => {
	it('never returns auto at any level, inside or outside the folder', () => {
		for (const mode of ['ask', 'folder', 'all'] as const)
			for (const leaves of [false, true]) expect(approvalPlan(mode, leaves, true)).toBe('normal');
	});

	it('still lets the fence-less case through as before when the flag is false', () => {
		expect(approvalPlan('all', true, false)).toBe('auto');
	});
});

describe('migrateApproval', () => {
	it('a new install (nothing stored) stores nothing and reads folder', () => {
		expect(migrateApproval({}, true)).toEqual({ note: false, store: null });
		expect(normalizeApproval(undefined)).toBe('folder');
	});

	it('an install that stored a level keeps it, with no note', () => {
		for (const level of ['ask', 'folder', 'all'])
			expect(migrateApproval({ toolApproval: level }, false)).toEqual({ note: false, store: null });
	});

	it('an existing install that never set it ran on the old all default: store all, show the note once', () => {
		expect(migrateApproval({ theme: 'dark' }, false)).toEqual({ note: true, store: 'all' });
	});
});

describe('the setting registry default for "Approve tool calls"', () => {
	it('is the opened folder, so a new install does not start at everything', () => {
		expect(SETTING_CONFIG_DEFAULT[SETTINGS_KEYS.TOOL_APPROVAL]).toBe('folder');
		expect(DEFAULT_TOOL_APPROVAL).toBe('folder');
	});
});
