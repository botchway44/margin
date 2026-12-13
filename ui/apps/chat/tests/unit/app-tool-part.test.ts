import { appToolPart, CHANGE_TOOL_NAMES } from '#lib/utils/app-tool-part.ts';
import { GOOGLE_TOOLS } from '#lib/utils/google-tool.ts';
import { describe, expect, it } from 'vitest';

describe('the part of the app a tool is listed under', () => {
	it('puts EVERY Google tool under Google, the three Sheets readers and the one that changes cells too (they used to land in "Other app tools")', () => {
		for (const name of GOOGLE_TOOLS) expect(appToolPart(name), name).toBe('Google');

		expect(appToolPart('sheets_info')).toBe('Google');
		expect(appToolPart('sheets_read')).toBe('Google');
		expect(appToolPart('sheets_search')).toBe('Google');
	});

	it('keeps the other parts, and an unknown app tool in "Other app tools"', () => {
		expect(appToolPart('task_add')).toBe('Tasks');
		expect(appToolPart('tasks_list')).toBe('Google'); // the Google Tasks reader, not the app's task list
		expect(appToolPart('schedule_create')).toBe('Scheduled jobs');
		expect(appToolPart('something_else')).toBe('Other app tools');
	});

	it('assumes an unlisted Google change tool is a change (the safe class)', () => {
		expect(CHANGE_TOOL_NAMES).toEqual(['sheets_update']);
		expect(GOOGLE_TOOLS).toContain('sheets_update');
	});
});
