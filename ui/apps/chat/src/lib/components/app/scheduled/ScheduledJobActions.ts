/** The things a job's menu and page can do, shared so the list and the detail page act the same way. */
import { approveJob, deleteJob, runJob, setJobEnabled } from '#lib/services/schedule.service.ts';
import type { JobRow } from '#lib/utils/schedule-tool.ts';

export interface ActionResult {
	message: string;
	isError: boolean;
	reload: boolean;
}

const failed = (error: unknown): ActionResult => ({ isError: true, message: error instanceof Error ? error.message : String(error), reload: false });

export async function approve(job: JobRow): Promise<ActionResult> {
	try {
		const result = await approveJob(job.id);

		if (result.ok) return { isError: false, message: `Approved "${job.name}".`, reload: true };

		return { isError: !result.cancelled, message: result.cancelled ? 'Not approved.' : (result.error ?? 'Not approved.'), reload: true };
	} catch (error) {
		return failed(error);
	}
}

export async function runNow(job: JobRow): Promise<ActionResult> {
	try {
		await runJob(job.id);

		return { isError: false, message: 'Started. The run shows in its history when it finishes.', reload: true };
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
