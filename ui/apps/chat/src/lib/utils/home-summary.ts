/** The one muted line a closed Home section shows, and the words a status says when you hover it. Plain words, no data loading here. */

type Relative = (epoch: number | null | undefined) => string;

interface JobLike {
	approved: boolean;
	enabled: boolean;
	nextRun: number | null | undefined;
	pausedByFailure?: boolean;
	running?: boolean;
}

const plural = (n: number, one: string, many = one) => (n === 1 ? one : many);

/** "1 active, next in 90 min". What needs a look comes first: running, approval, failures, paused, then the active ones. */
export function jobsSummary(jobs: JobLike[], relative: Relative): string {
	if (jobs.length === 0) return 'None yet';

	const running = jobs.filter((j) => j.running).length;
	const rest = jobs.filter((j) => !j.running);
	const approval = rest.filter((j) => !j.approved).length;
	const failed = rest.filter((j) => j.approved && j.pausedByFailure).length;
	const paused = rest.filter((j) => j.approved && !j.pausedByFailure && !j.enabled).length;
	const active = rest.filter((j) => j.approved && j.enabled && !j.pausedByFailure);
	const parts: string[] = [];

	if (running) parts.push(`${running} running`);

	if (approval) parts.push(`${approval} needs your approval`);

	if (failed) parts.push(`${failed} failed 3 times`);

	if (paused) parts.push(`${paused} paused`);

	if (active.length) {
		const next = active.map((j) => j.nextRun).filter((n): n is number => typeof n === 'number' && n > 0).sort((a, b) => a - b)[0];

		parts.push(`${active.length} active${next ? `, next ${relative(next)}` : ''}`);
	}

	return parts.join(', ');
}

/** "1 in progress, 2 to do" */
export function listSummary(tasks: { status: string }[]): string {
	if (tasks.length === 0) return 'Nothing on the list';

	const doing = tasks.filter((t) => t.status === 'doing').length;
	const todo = tasks.length - doing;

	return [doing ? `${doing} in progress` : '', todo ? `${todo} to do` : ''].filter(Boolean).join(', ');
}

/** "2 files, newest b.csv" */
export function filesSummary(files: { modified: number; name: string }[]): string {
	if (files.length === 0) return 'Nothing yet';

	const newest = files.reduce((a, b) => (b.modified > a.modified ? b : a));

	return `${files.length} ${plural(files.length, 'file', 'files')}, newest ${newest.name}`;
}

/** "Latest: Plan the trip, 5 min ago" (chats keep their time in milliseconds) */
export function chatsSummary(chats: { lastModified: number; name: string }[], relative: Relative): string {
	if (chats.length === 0) return 'No chats yet';

	const latest = chats.reduce((a, b) => (b.lastModified > a.lastModified ? b : a));

	return `Latest: ${latest.name || 'Untitled chat'}, ${relative(latest.lastModified / 1000)}`;
}

const HINTS: Record<string, string> = {
	'Active': 'Active: it will run at its next time.',
	'Failed 3 times': 'Paused after failing 3 times in a row. Open it to see why, then turn it back on.',
	'Needs your approval': 'Waiting for you. Open it and approve it, or it never runs.',
	'Paused': 'Paused: it does not run until you turn it back on.',
	'Ready to review': 'Finished. Open the chat to look at the result.',
	'Needs your input': 'Waiting for your answer. Open the chat to reply.',
	'Running now': 'Running right now. Open it to watch.',
	'To do': 'Not started yet.',
	'Working on it': 'The assistant is working on this now.'
};

/** The longer words behind a status pill; an unknown status just repeats itself, so a tooltip never says nothing. */
export function statusHint(text: string): string {
	return HINTS[text] ?? text;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The tooltip on a running part: "Running since 12:04." for a start today, "Running since Dec 6, 08:00." for an older one, plain "Running." when the start is not known. */
export function runningHint(since: number | undefined, now: Date = new Date()): string {
	if (!since) return 'Running.';

	const start = new Date(since * 1000);
	const clock = `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`;

	return start.toDateString() === now.toDateString() ? `Running since ${clock}.` : `Running since ${MONTHS[start.getMonth()]} ${start.getDate()}, ${clock}.`;
}
