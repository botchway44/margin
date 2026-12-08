import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The Systems panel moved from Home to its own page. Nothing the old panel showed may be lost: every tile, status and action is listed here.
const panel = readFileSync(new URL('../../src/lib/components/app/systems/SystemsPanel.svelte', import.meta.url), 'utf8');

describe('the Systems page keeps the whole old panel', () => {
	it.each(['Chat model', 'Chat store', 'Sandbox machine', 'Traces (Phoenix)', 'Web search (SearXNG)', 'Approvals', 'Logs'])('has the tile "%s"', (title) => {
		expect(panel).toContain(`title="${title}"`);
	});

	it.each(['Configure', 'open-docker', 'Open Docker', 'Restart', 'Reset', 'Start', 'Stop', 'Not reachable', 'Needs the desktop app', 'Not set up', 'Answering', 'Running', 'Stopped', 'controls-missing', 'activity-expand', 'glance-live', 'ModelActivityChart', 'ModelConfigDialog', 'ModelActivityDialog'])('keeps %s', (piece) => {
		expect(panel).toContain(piece);
	});

	it('keeps the model line with its context size, cache type and port', () => {
		expect(panel).toContain('CONTEXT');
		expect(panel).toContain('CACHE_TYPE');
		expect(panel).toContain(':8123');
	});
});
