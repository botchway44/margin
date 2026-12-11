/**
 * THE one place that says what a scheduled run's status means to a person: a plain word, a dot (colour AND shape, via StatusDot)
 * and a sentence for the tooltip. Every screen that shows a run's status (the task's History, the Runs rail, Updates, the run chat
 * itself) reads this, so a run that is still going is never drawn as "Failed". The statuses are the ones the store writes (schedule.py,
 * agent_run.py, catchup.py): ok, running, error, timeout, busy, interrupted, stopped, skipped, missed.
 */
import type { DotState } from '#lib/components/app/misc/StatusDot.svelte';

export interface RunStatusInfo {
	/** Red: something went wrong. Hollow and green are never "failed". */
	failed: boolean;
	hint: string;
	label: string;
	/** Still going: the screen keeps refreshing and shows its working indicator. */
	live: boolean;
	state: DotState;
}

const INFO: Record<string, RunStatusInfo> = {
	busy: { failed: false, hint: 'The model was busy with your chat, so it did not run. It tries again next time.', label: 'Model was busy', live: false, state: 'stopped' },
	error: { failed: true, hint: 'The run stopped with an error. Open it to see why.', label: 'Failed', live: false, state: 'down' },
	interrupted: { failed: true, hint: 'Margin was closed while it was running, so it did not finish.', label: 'Interrupted', live: false, state: 'down' },
	missed: { failed: true, hint: 'The task was due while Margin was closed.', label: 'Missed', live: false, state: 'down' },
	ok: { failed: false, hint: 'It finished and wrote its report.', label: 'Done', live: false, state: 'running' },
	running: { failed: false, hint: 'It is running now. This page updates by itself when it finishes.', label: 'Running', live: true, state: 'working' },
	skipped: { failed: false, hint: 'The task was due but did not start.', label: 'Not run', live: false, state: 'stopped' },
	stopped: { failed: false, hint: 'It was stopped on purpose before it finished.', label: 'Stopped', live: false, state: 'stopped' },
	timeout: { failed: true, hint: 'It ran for too long, so it was stopped.', label: 'Took too long', live: false, state: 'down' }
};

const UNKNOWN: RunStatusInfo = { failed: false, hint: 'It ended without a report.', label: 'Ended', live: false, state: 'stopped' };

export function runStatusInfo(status: string | null | undefined): RunStatusInfo {
	return INFO[status ?? ''] ?? UNKNOWN;
}

export function isLiveRun(status: string | null | undefined): boolean {
	return runStatusInfo(status).live;
}

/** The Updates list has its own kinds for runs that did not go well; they are the same statuses. */
export function updateKindRunStatus(kind: string): string {
	return kind === 'problem' ? 'error' : kind;
}
