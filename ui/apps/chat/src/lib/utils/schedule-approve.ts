/**
 * The approve card under a schedule_create call. The card is drawn from the job the chat store holds, found by an id
 * the store made: nothing the model wrote is shown as the job. Approving is only offered where the desktop app can
 * show its own confirmation; the model has no way to approve.
 */
import type { JobRow } from './schedule-tool.ts';

/** The store's reply to a create starts "Created <id> " (formatScheduleReply); an error reply never does. */
const CREATED = /^Created (j-[0-9a-f]{8}) /;

/** The job id in a schedule_create tool result (the store's own reply text), or null. */
export function jobIdFromResult(result: string | undefined, isError?: boolean): string | null {
	if (!result || isError) return null;

	return CREATED.exec(result)?.[1] ?? null;
}

export type ApproveCardState = 'approve' | 'desktop-only' | 'approved' | 'gone';

/** What the card offers: Approve (desktop app), a note to use the desktop app, or the approved line. */
export function approveCardState(job: Pick<JobRow, 'approved'> | null | undefined, hasDesktopBridge: boolean): ApproveCardState {
	if (!job) return 'gone';

	if (job.approved) return 'approved';

	return hasDesktopBridge ? 'approve' : 'desktop-only';
}
