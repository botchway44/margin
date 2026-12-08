/**
 * The rules behind Home's briefing, pure so they are tested without a screen: the greeting, the live counts, what is
 * "for you", and how updates group into topics. Nothing here is specific to one connector or one kind of job.
 */
import type { JobRow } from './schedule-tool.ts';
import type { TaskRow } from './task-tool.ts';
import type { SystemsState } from '#lib/services/systems.service.ts';
import type { UpdateItem } from '#lib/services/updates.service.ts';

/** Margin does not know the person's name from any real data, so the greeting is a time of day only. */
export const greetingFor = (hour: number): string => (hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Good evening');

export interface ForYouItem {
	id: string;
	title: string;
	summary: string;
	/** where it came from, e.g. "From email from a recruiter"; empty when unknown */
	meta: string;
	chip: string;
	tone: 'attention' | 'bad';
	/** what the one button does: open a task, or a job's page */
	target: { kind: 'task'; task: TaskRow } | { kind: 'job'; job: string };
	/** the label of the one button */
	action: string;
}

type HomeJob = JobRow & { pausedByFailure?: boolean };

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** What waits for the person: tasks needing input, tasks to review, jobs to approve, jobs that failed. */
export function forYouItems(tasks: TaskRow[] | null, jobs: HomeJob[] | null): ForYouItem[] {
	const items: ForYouItem[] = [];

	for (const t of (tasks ?? []).filter((x) => x.status === 'input'))
		items.push({ action: 'Answer', chip: 'Needs your input', id: `task-${t.id}`, meta: t.source ? `From ${t.source}` : '', summary: oneLine(t.note), target: { kind: 'task', task: t }, title: t.title, tone: 'attention' });

	for (const t of (tasks ?? []).filter((x) => x.status === 'review'))
		items.push({ action: 'Review', chip: 'Ready to review', id: `task-${t.id}`, meta: t.source ? `From ${t.source}` : '', summary: oneLine(t.note), target: { kind: 'task', task: t }, title: t.title, tone: 'attention' });

	for (const j of (jobs ?? []).filter((x) => !x.approved))
		items.push({ action: 'Approve', chip: 'Needs your approval', id: `job-${j.id}`, meta: 'Scheduled task', summary: oneLine(j.prompt), target: { job: j.id, kind: 'job' }, title: j.name, tone: 'attention' });

	for (const j of (jobs ?? []).filter((x) => x.approved && x.pausedByFailure))
		items.push({ action: 'Look', chip: 'Failed 3 times', id: `job-${j.id}`, meta: 'Scheduled task', summary: 'Paused until you look at it.', target: { job: j.id, kind: 'job' }, title: j.name, tone: 'bad' });

	return items;
}

export type TopicIconName = 'alert' | 'report' | 'warning';

export const topicIcon = (kind: UpdateItem['kind']): TopicIconName => (kind === 'problem' || kind === 'missed' || kind === 'skipped' ? 'warning' : kind === 'alert' ? 'alert' : 'report');

export interface Topic {
	job: string;
	title: string;
	summary: string;
	/** how many updates the topic holds */
	count: number;
	unread: number;
	latest: UpdateItem;
	time: number;
}

/** One topic for each job that has updates: its newest text, a count, and the newest update to open. Topics with unread updates come first. */
export function groupTopics(updates: UpdateItem[]): Topic[] {
	const byJob = new Map<string, UpdateItem[]>();

	for (const u of updates) byJob.set(u.job, [...(byJob.get(u.job) ?? []), u]);

	return [...byJob.entries()]
		.map(([job, list]) => {
			const latest = [...list].sort((a, b) => b.time - a.time)[0];

			return { count: list.length, job, latest, summary: oneLine(latest.body || latest.title), time: latest.time, title: latest.jobName, unread: list.filter((u) => !u.read).length };
		})
		.sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || b.time - a.time);
}

export interface BriefPart {
	text: string;
	strong?: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The headline under the greeting, with the live numbers as emphasised words. */
export function briefLine(todos: number, topics: number): BriefPart[] {
	if (!todos && !topics) return [{ text: 'You are all caught up.' }];

	if (!topics) return [{ text: 'You have ' }, { strong: true, text: plural(todos, 'to-do', 'to-dos') }, { text: ' waiting.' }];

	if (!todos) return [{ text: 'You have ' }, { strong: true, text: plural(topics, 'topic', 'topics') }, { text: ' to catch up on.' }];

	return [{ text: 'You have ' }, { strong: true, text: plural(todos, 'to-do', 'to-dos') }, { text: ' and ' }, { strong: true, text: plural(topics, 'topic', 'topics') }, { text: ' to catch up on.' }];
}

/** "Updated 2 minutes ago": how old what is on screen is. Times in milliseconds. */
export function updatedLabel(now: number, at: number | null): string {
	if (at === null) return 'Not updated yet';

	const seconds = Math.max(0, Math.round((now - at) / 1000));

	if (seconds < 45) return 'Updated just now';

	const minutes = Math.round(seconds / 60);

	if (minutes < 60) return `Updated ${plural(minutes, 'minute', 'minutes')} ago`;

	const hours = Math.round(minutes / 60);

	return hours < 36 ? `Updated ${plural(hours, 'hour', 'hours')} ago` : `Updated ${plural(Math.round(hours / 24), 'day', 'days')} ago`;
}

/** Updates the task list wrote about itself ("Ready for your review: ...") are already in "For you": they are not topics. */
const ABOUT_A_TASK = /^(Ready for your review|Needs your input):/;

/** The topics that still have something unread, newest first: what there is to catch up on. */
export const topicsToCatchUp = (updates: UpdateItem[]): Topic[] => groupTopics(updates.filter((u) => !ABOUT_A_TASK.test(u.title))).filter((t) => t.unread > 0);

export interface SystemsHealth {
	/** one short label for each part that matters to chatting, with a dot colour */
	parts: { label: string; ok: boolean }[];
	/** plain words, only when something needs the person's attention */
	attention: string[];
}

/** The compact Systems row on Home: model and store always, the sandbox when it says why it is not running. */
export function systemsHealth(systems: SystemsState | null): SystemsHealth {
	if (!systems) return { attention: [], parts: [] };

	const parts = [
		{ label: systems.model.running ? 'Model running' : 'Model stopped', ok: systems.model.running },
		{ label: systems.store.running ? 'Store running' : 'Store stopped', ok: systems.store.running }
	];
	const attention: string[] = [];

	if (!systems.model.running) attention.push('The chat model is stopped, so chats cannot answer.');

	if (!systems.store.running) attention.push('The chat store is stopped, so chats, tasks and settings are not saved.');

	if (systems.controlsMissing) attention.push('The desktop app needs to be quit and opened again to control these parts.');

	if (!systems.sandbox.running && systems.sandbox.detail) {
		parts.push({ label: 'Sandbox off', ok: false });
		attention.push(`The sandbox is not running: ${systems.sandbox.detail}`);
	}

	return { attention, parts };
}
