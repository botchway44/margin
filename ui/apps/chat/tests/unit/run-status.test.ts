import { isLiveRun, runStatusInfo, updateKindRunStatus } from '#lib/utils/run-status.ts';
import { railData } from '#lib/utils/schedule-runs.ts';
import { describe, expect, it } from 'vitest';

describe('one plain word, colour and shape for every run status', () => {
	it('a run that is still going is Running, never failed', () => {
		const info = runStatusInfo('running');

		expect(info).toMatchObject({ failed: false, label: 'Running', live: true, state: 'working' });
		expect(isLiveRun('running')).toBe(true);
		expect(isLiveRun('ok')).toBe(false);
	});

	it('ok is Done in green, a real failure is red', () => {
		expect(runStatusInfo('ok')).toMatchObject({ failed: false, label: 'Done', state: 'running' });
		expect(runStatusInfo('error')).toMatchObject({ failed: true, label: 'Failed', state: 'down' });
		expect(runStatusInfo('timeout')).toMatchObject({ failed: true, label: 'Took too long', state: 'down' });
		expect(runStatusInfo('interrupted')).toMatchObject({ failed: true, label: 'Interrupted' });
	});

	it('stopped on purpose, busy and skipped are hollow rings, not red', () => {
		for (const [status, label] of [['stopped', 'Stopped'], ['busy', 'Model was busy'], ['skipped', 'Not run']] as const) {
			expect(runStatusInfo(status)).toMatchObject({ failed: false, label, state: 'stopped' });
		}
	});

	it('an unknown status gets a plain word and is not called a failure', () => {
		expect(runStatusInfo('weird')).toMatchObject({ failed: false, label: 'Ended' });
		expect(runStatusInfo(undefined).label).toBe('Ended');
	});

	it('every status has a hint sentence for the tooltip', () => {
		for (const s of ['ok', 'running', 'error', 'timeout', 'busy', 'interrupted', 'stopped', 'skipped', 'missed']) expect(runStatusInfo(s).hint.length).toBeGreaterThan(10);
	});

	it('update kinds map onto the same statuses', () => {
		expect(updateKindRunStatus('problem')).toBe('error');
		expect(updateKindRunStatus('missed')).toBe('missed');
		expect(updateKindRunStatus('skipped')).toBe('skipped');
	});

	it('the Runs rail carries the status so a running run is not "failed"', () => {
		const rows = railData([{ answer: '', error: '', finished: 0, started: 5, status: 'running', trigger: 'manual' }], {}, '5000').rows;

		expect(rows[0].status).toBe('running');
	});
});
