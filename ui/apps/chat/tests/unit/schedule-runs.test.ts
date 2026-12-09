import { approveCardState, jobIdFromResult } from '#lib/utils/schedule-approve.ts';
import { FAKE_CONNECTORS } from './connectors-fixture.ts';
import { connectorsUsed, producedUpdate, railData, runKey, runLabel } from '#lib/utils/schedule-runs.ts';
import type { RunRow } from '#lib/utils/schedule-tool.ts';
import { describe, expect, it } from 'vitest';

const run = (started: number, extra: Partial<RunRow> = {}): RunRow => ({ answer: 'done', error: '', finished: started + 5, started, status: 'ok', trigger: 'schedule', ...extra });

describe('run ids and labels', () => {
	it('uses the record id, else the file stem in milliseconds', () => {
		expect(runKey(run(1700000000.25))).toBe('1700000000250');
		expect(runKey({ id: 'r-1', started: 5 })).toBe('r-1');
		expect(runKey(run(1796684406.800766))).toBe('1796684406800'); // cut, never rounded up to ...801
	});

	it('marks manual runs', () => {
		expect(runLabel(run(1700000000))).not.toContain('Manual');
		expect(runLabel(run(1700000000, { trigger: 'manual' }))).toMatch(/ · Manual$/);
	});
});

describe('rail data', () => {
	const steps = [
		{ ok: true, tool: 'notes_read' },
		{ ok: true, tool: 'browser_open' },
		{ ok: true, tool: 'notes_read' },
		{ ok: true, tool: 'exec_shell_command' }
	];

	it('finds the connectors a run used, once each, in order', () => {
		expect(connectorsUsed(steps, FAKE_CONNECTORS)).toEqual([{ id: 'notes', label: 'Notebooks' }, { id: 'web', label: 'Web (public sites)' }]);
		expect(connectorsUsed(undefined)).toEqual([]);
	});

	it('lists runs newest first, highlights the open one, and flags updates and failures', () => {
		const runs = [run(100), run(300, { steps, outputs: [{ name: 'brief.md', path: '/x/brief.md' }] }), run(200, { status: 'error' })];
		const data = railData(runs, { report: 'always' }, runKey(runs[1]), FAKE_CONNECTORS);

		expect(data.rows.map((r) => r.key)).toEqual(['300000', '200000', '100000']);
		expect(data.rows.map((r) => r.current)).toEqual([true, false, false]);
		expect(data.rows.map((r) => r.status)).toEqual(['ok', 'error', 'ok']);
		expect(data.rows[1].update).toBe(false);
		expect(data.outputs).toEqual([{ name: 'brief.md', path: '/x/brief.md' }]);
		expect(data.connectors.map((c) => c.id)).toEqual(['notes', 'web']);
	});

	it('omits outputs the record does not have', () => {
		expect(railData([run(1)], { report: 'always' }, '1000').outputs).toEqual([]);
	});

	it('counts notify_me as an update even when the job reports only when noticed', () => {
		expect(producedUpdate(run(1, { steps: [{ ok: true, tool: 'notify_me' }] }), { report: 'when_noticed' })).toBe(true);
		expect(producedUpdate(run(1), { report: 'when_noticed' })).toBe(false);
	});
});

describe('approve card rules', () => {
	it('takes the id from the store reply and ignores errors and look-alikes', () => {
		expect(jobIdFromResult('Created j-1a2b3c4d "x": ...')).toBe('j-1a2b3c4d');
		expect(jobIdFromResult('Schedule error: Created j-1a2b3c4d ')).toBeNull();
		expect(jobIdFromResult('Schedule error: j-1a2b3c4d', true)).toBeNull();
		expect(jobIdFromResult('no job here')).toBeNull();
		expect(jobIdFromResult('j-short')).toBeNull();
	});

	it('offers Approve only with the desktop bridge, and only for a job still waiting', () => {
		expect(approveCardState({ approved: false }, true)).toBe('approve');
		expect(approveCardState({ approved: false }, false)).toBe('desktop-only');
		expect(approveCardState({ approved: true }, true)).toBe('approved');
		expect(approveCardState(null, true)).toBe('gone');
	});
});

import { permissionLines } from '#lib/utils/schedule-runs.ts';

describe('permissionLines', () => {
	it('names what the task may use, and what that access switches off', () => {
		const lines = permissionLines({ access: [{ connector: 'notes', accounts: ['work'] }, { connector: 'web' }] }, FAKE_CONNECTORS);

		expect(lines[0]).toBe('Web (public sites)');
		expect(lines).toContain('Notebooks (read-only): work');
		expect(lines.at(-1)).toBe('Not available to it: Sandbox machine');
	});

	it('says what a plain task may use, and shows an id the list does not know instead of hiding it', () => {
		expect(permissionLines({ access: [{ connector: 'web' }, { connector: 'sandbox' }] }, FAKE_CONNECTORS)).toEqual(['Web (public sites)', 'Sandbox machine']);
		expect(permissionLines({ access: [{ connector: 'ghost' }] }, FAKE_CONNECTORS)).toEqual(['ghost']);
		expect(permissionLines({}, FAKE_CONNECTORS)).toEqual(['Nothing but its own thinking']);
	});
});
