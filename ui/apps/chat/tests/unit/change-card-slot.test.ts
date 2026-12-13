// The generic slot under a tool block draws the change card only for the tool a connector names (sheets_update) and only for the store's own first line.
// Text that reads the same from a shell echo, an MCP server or any other tool draws nothing, so a model cannot show a change by writing its sentence.
import { resultActionFor } from '#lib/components/app/tool-results/result-actions.ts';
import { describe, expect, it } from 'vitest';

const PREPARED = "Prepared c-0123456789ab: 1 cell waits for the person's approval on the card below. Nothing is written yet.";

describe('the change card in the result-action slot', () => {
	it('is drawn for the Sheets change tool', () => {
		expect(resultActionFor(PREPARED, 'sheets_update')?.id).toBe('change');
	});

	it('is not drawn for another tool whose result has the same words', () => {
		for (const tool of ['exec_shell_command', 'sheets_read', 'some_mcp_server__echo', 'web_fetch', '', undefined]) expect(resultActionFor(PREPARED, tool)?.id, String(tool)).not.toBe('change');
	});

	it('is not drawn for an error result of the Sheets tool, or for the sentence inside other text', () => {
		expect(resultActionFor(`Google error: ${PREPARED}`, 'sheets_update')).toBeNull();
		expect(resultActionFor(`row A: ${PREPARED}`, 'sheets_update')).toBeNull();
		expect(resultActionFor('Google error: that spreadsheet is view-only.', 'sheets_update')).toBeNull();
	});
});
