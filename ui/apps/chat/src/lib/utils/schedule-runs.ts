/**
 * The data behind the Scheduled pages and the Runs rail: ids, labels and the connectors a run used. Pure, so the
 * rules are tested without a screen.
 */
import type { JobRow, RunRow } from './schedule-tool.ts';

export type Connector = 'gmail' | 'calendar' | 'drive' | 'contacts' | 'tasks';

export const CONNECTOR_LABELS: Record<Connector, string> = {
	calendar: 'Calendar',
	contacts: 'Contacts',
	drive: 'Drive',
	gmail: 'Gmail',
	tasks: 'Tasks'
};

const TOOL_CONNECTOR: Record<string, Connector> = {
	calendar_list: 'calendar',
	contacts_search: 'contacts',
	drive_read: 'drive',
	drive_search: 'drive',
	gmail_read: 'gmail',
	gmail_search: 'gmail',
	tasks_list: 'tasks'
};

/** The id the chat store knows a run by: its own id, else the file stem (start time in milliseconds). */
export function runKey(run: Pick<RunRow, 'id' | 'started'>): string {
	return run.id ?? String(Math.round(run.started * 1000));
}

/** "Oct 1 at 8:53 AM" (the locale's order), with " · Manual" for a run started by hand. */
export function runLabel(run: Pick<RunRow, 'started' | 'trigger'>): string {
	const date = new Date(run.started * 1000);
	const day = date.toLocaleDateString([], { day: 'numeric', month: 'short' });
	const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

	return `${day} at ${time}${run.trigger === 'manual' ? ' · Manual' : ''}`;
}

/** Whether a run left the person an update: it called notify_me, or the job reports every run and this one finished. */
export function producedUpdate(run: Pick<RunRow, 'status' | 'answer' | 'steps'>, job: Pick<JobRow, 'report'>): boolean {
	if (run.steps?.some((step) => step.tool === 'notify_me' && step.ok)) return true;

	return run.status === 'ok' && (job.report ?? 'always') === 'always' && Boolean(run.answer);
}

/** The connectors a run used, in the order it first used them. */
export function connectorsUsed(steps: RunRow['steps']): Connector[] {
	const seen: Connector[] = [];

	for (const step of steps ?? []) {
		const connector = TOOL_CONNECTOR[step.tool];

		if (connector && !seen.includes(connector)) seen.push(connector);
	}

	return seen;
}

export interface RailData {
	rows: { key: string; label: string; update: boolean; current: boolean; failed: boolean }[];
	outputs: { name: string; url?: string; path?: string }[];
	connectors: Connector[];
}

/** What the Runs rail shows for the open run: every run newest first, its outputs and the connectors it used. */
export function railData(runs: RunRow[], job: Pick<JobRow, 'report'>, openRun: string): RailData {
	const current = runs.find((run) => runKey(run) === openRun);

	return {
		connectors: connectorsUsed(current?.steps),
		outputs: current?.outputs ?? [],
		rows: [...runs]
			.sort((a, b) => b.started - a.started)
			.map((run) => ({
				current: runKey(run) === openRun,
				failed: run.status !== 'ok' && run.status !== 'stopped',
				key: runKey(run),
				label: runLabel(run),
				update: producedUpdate(run, job)
			}))
	};
}

/** What a job may use when it runs, as lines for the Permissions block. */
export function permissionLines(job: Pick<JobRow, 'signedIn' | 'googleAccounts'>): string[] {
	const accounts = job.googleAccounts ?? [];
	const lines: string[] = [];

	for (const email of accounts) lines.push(`Reads Gmail, Calendar, Drive, Contacts and Tasks of ${email} (read-only)`);

	if (job.signedIn === true) lines.push('Uses your signed-in browser (needs the app open)');

	if (accounts.length) lines.push('No sandbox or browser tools: it only reads those accounts');
	else if (job.signedIn !== true) lines.push('Sandbox machine and a hidden browser only; none of your accounts');

	return lines;
}
