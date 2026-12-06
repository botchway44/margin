import { approvalPlan, normalizeApproval, DEFAULT_TOOL_APPROVAL } from '#lib/utils/tool-approval.ts';
import { describe, expect, it } from 'vitest';

describe('approvalPlan', () => {
	it('ask: the usual prompt inside the folder, the outside card when leaving it', () => {
		expect(approvalPlan('ask', false)).toBe('normal');
		expect(approvalPlan('ask', true)).toBe('outside-card');
	});

	it('folder: automatic inside the folder, the outside card when leaving it', () => {
		expect(approvalPlan('folder', false)).toBe('auto');
		expect(approvalPlan('folder', true)).toBe('outside-card');
	});

	it('all: automatic everywhere', () => {
		expect(approvalPlan('all', false)).toBe('auto');
		expect(approvalPlan('all', true)).toBe('auto');
	});
});

describe('normalizeApproval', () => {
	it('accepts the three levels and falls back to the default for anything else', () => {
		for (const level of ['ask', 'folder', 'all'] as const) expect(normalizeApproval(level)).toBe(level);

		for (const bad of [undefined, null, '', 'yes', true, 3]) expect(normalizeApproval(bad)).toBe(DEFAULT_TOOL_APPROVAL);

		expect(DEFAULT_TOOL_APPROVAL).toBe('all'); // the user asked for commands to be approved automatically
	});
});
