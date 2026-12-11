/** The things a job's menu and page can do, shared so the list and the detail page act the same way. */
import { approveJob, deleteJob, runJob, setJobEnabled, setJobReport, stopJob } from '#lib/services/schedule.service.ts';
import { describeError } from '#lib/services/store-error.ts';
import type { JobRow } from '#lib/utils/schedule-tool.ts';

export interface ActionResult {
	message: string;
	isError: boolean;
	reload: boolean;
}

const failed = (error: unknown): ActionResult => ({ isError: true, message: describeError(error), reload: false });

export async function approve(job: JobRow): Promise<ActionResult> {
	try {
		const result = await approveJob(job.id);

		if (result.ok) return { isError: false, message: `Approved "${job.name}".`, reload: true };

		return { isError: !result.cancelled && result.readFirst !== true, message: result.cancelled && !result.keyChanged ? 'Not approved.' : (result.error ?? 'Not approved.'), reload: true };
	} catch (error) {
		return failed(error);
	}
}

export async function runNow(job: JobRow): Promise<ActionResult> {
	try {
		await runJob(job.id);

		return { isError: false, message: 'Started. It shows in the history now, and updates by itself when it finishes.', reload: true };
	} catch (error) {
		return failed(error);
	}
}

/** A job paused by repeated failures goes back through the approval dialog; others flip their switch. */
export async function togglePaused(job: JobRow): Promise<ActionResult> {
	if (job.pausedByFailure) return approve(job);

	try {
		await setJobEnabled(job.id, !job.enabled);

		return { isError: false, message: job.enabled ? 'Paused.' : 'Resumed.', reload: true };
	} catch (error) {
		return failed(error);
	}
}

export async function remove(job: JobRow): Promise<ActionResult> {
	try {
		await deleteJob(job.id);

		return { isError: false, message: 'Deleted.', reload: true };
	} catch (error) {
		return failed(error);
	}
}

export async function stop(job: JobRow): Promise<ActionResult> {
	try {
		await stopJob(job.id);

		return { isError: false, message: 'Stopping.', reload: true };
	} catch (error) {
		return failed(error);
	}
}

/** How much a job tells the person: after every run, only when it sees something, or never (problems always come through). */
export const REPORT_CHOICES = [
	{ label: 'Tell me after every run', value: 'always' },
	{ label: 'Only when it sees something', value: 'when_noticed' },
	{ label: 'Never tell me (except problems)', value: 'never' }
] as const;

export async function setReport(job: JobRow, report: string): Promise<ActionResult> {
	try {
		await setJobReport(job.id, report);

		return { isError: false, message: 'Saved.', reload: true };
	} catch (error) {
		return failed(error);
	}
}

/** Denying a proposed job discards it: it never ran, so it is removed through the same route as Delete. */
export async function deny(job: JobRow): Promise<ActionResult> {
	const result = await remove(job);

	return result.isError ? result : { ...result, message: `Denied "${job.name}".` };
}
