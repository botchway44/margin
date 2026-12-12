/**
 * The rules behind Home's briefing, pure so they are tested without a screen: the greeting, the live counts, what is
 * "for you", and how updates group into topics. Nothing here is specific to one connector or one kind of job.
 */
import { DOWN_HOME, FAILING_HOME, modelHealthOf, modelRetryLine } from './model-health.ts';
import type { JobRow } from './schedule-tool.ts';
import type { TaskRow } from './task-tool.ts';
import type { DotState } from '#lib/components/app/misc/StatusDot.svelte';
import type { CatchupState, CatchupTopic } from '#lib/services/catchup.service.ts';
import type { SystemsState } from '#lib/services/systems.service.ts';
import type { UpdateItem } from '#lib/services/updates.service.ts';

/** Margin does not know the person's name from any real data, so the greeting is a time of day only. */
export const greetingFor = (hour: number): string =>
	hour >= 5 && hour < 12
		? 'Good morning'
		: hour >= 12 && hour < 18
			? 'Good afternoon'
			: 'Good evening';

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
		items.push({
			action: 'Answer',
			chip: 'Needs your input',
			id: `task-${t.id}`,
			meta: t.source ? `From ${t.source}` : '',
			summary: oneLine(t.note),
			target: { kind: 'task', task: t },
			title: t.title,
			tone: 'attention'
		});

	for (const t of (tasks ?? []).filter((x) => x.status === 'review'))
		items.push({
			action: 'Review',
			chip: 'Ready to review',
			id: `task-${t.id}`,
			meta: t.source ? `From ${t.source}` : '',
			summary: oneLine(t.note),
			target: { kind: 'task', task: t },
			title: t.title,
			tone: 'attention'
		});

	for (const j of (jobs ?? []).filter((x) => !x.approved && !x.system)) // the built-in Catch me up has its own line at the top
		items.push({
			action: 'Approve',
			chip: 'Needs your approval',
			id: `job-${j.id}`,
			meta: 'Scheduled task',
			summary: oneLine(j.prompt),
			target: { job: j.id, kind: 'job' },
			title: j.name,
			tone: 'attention'
		});

	for (const j of (jobs ?? []).filter((x) => x.approved && x.pausedByFailure))
		items.push({
			action: 'Look',
			chip: 'Failed 3 times',
			id: `job-${j.id}`,
			meta: 'Scheduled task',
			summary: 'Paused until you look at it.',
			target: { job: j.id, kind: 'job' },
			title: j.name,
			tone: 'bad'
		});

	return items;
}

export type TopicIconName = 'alert' | 'report' | 'warning';

export const topicIcon = (kind: UpdateItem['kind']): TopicIconName =>
	kind === 'problem' || kind === 'missed' || kind === 'skipped'
		? 'warning'
		: kind === 'alert'
			? 'alert'
			: 'report';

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

			return {
				count: list.length,
				job,
				latest,
				summary: oneLine(latest.body || latest.title),
				time: latest.time,
				title: latest.jobName,
				unread: list.filter((u) => !u.read).length
			};
		})
		.sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || b.time - a.time);
}

/** One card in "Catch up", whichever way it was made: from the catch-up task's own topics, or (before it has ever run) from updates. */
export interface TopicView {
	key: string;
	title: string;
	summary: string;
	icon: TopicIconName;
	bad: boolean;
	chip: string;
	origin: { kind: 'updates'; topic: Topic } | { kind: 'catchup'; topic: CatchupTopic };
}

/** Updates the task list wrote about itself ("Ready for your review: ...") are already in "For you": they are not topics. */
const ABOUT_A_TASK = /^(Ready for your review|Needs your input):/;
/** An update Needs you already shows (or showed): urgent, and not a failure (those stay red cards) or a task's own note (that is in For you). */
const isNeedsUpdate = (u: UpdateItem): boolean =>
	u.urgent &&
	u.kind !== 'problem' &&
	u.kind !== 'missed' &&
	u.kind !== 'skipped' &&
	!ABOUT_A_TASK.test(u.title);
const sourceIcon = (topic: CatchupTopic): TopicIconName =>
	topic.source.kind === 'task' ? 'alert' : 'report';

/**
 * The topics Home shows. Once Catch me up has really run, they are ITS topics you have not opened yet. Until then they are the
 * update-derived ones, and `fresh` is false so nothing on screen claims they were just worked out.
 */
export function topicViews(
	catchup: CatchupState | null,
	updates: UpdateItem[]
): { views: TopicView[]; fresh: boolean } {
	const urgent = new Set(updates.filter(isNeedsUpdate).map((u) => u.id));

	if (catchup && catchup.runAt !== null)
		return {
			fresh: true,
			views: catchup.topics
				.filter((t) => !t.seen && !(t.source.kind === 'update' && urgent.has(t.source.id)))
				.map((t) => ({
					bad: false,
					chip: 'New',
					icon: sourceIcon(t),
					key: t.id,
					origin: { kind: 'catchup', topic: t },
					summary: t.summary,
					title: t.title
				}))
		};

	return {
		fresh: false,
		views: topicsToCatchUp(updates.filter((u) => !isNeedsUpdate(u))).map((t) => ({
			bad: t.latest.kind === 'problem',
			chip: `${t.unread} new`,
			icon: topicIcon(t.latest.kind),
			key: t.job,
			origin: { kind: 'updates', topic: t },
			summary: t.summary,
			title: t.title
		}))
	};
}

export type TopicTarget =
	| { kind: 'update'; item: UpdateItem }
	| { kind: 'task'; task: TaskRow }
	| { kind: 'task-by-id'; id: string }
	| { kind: 'run'; job: string; run: string }
	| { kind: 'gone' };

/**
 * What a catch-up topic opens: the thing it came from, found by the id it was written with. `gone` when that thing no longer exists.
 * A task Home does not hold is `task-by-id`, NOT gone: Home reads only open tasks, so one finished after catch-up ran is missing
 * from its snapshot yet still exists. The caller looks it up by id.
 */
export function topicTarget(
	source: CatchupTopic['source'],
	updates: UpdateItem[],
	tasks: TaskRow[]
): TopicTarget {
	if (source.kind === 'update') {
		const item = updates.find((u) => u.id === source.id);

		return item ? { item, kind: 'update' } : { kind: 'gone' };
	}

	if (source.kind === 'task') {
		const task = tasks.find((t) => t.id === source.id);

		return task ? { kind: 'task', task } : { id: source.id, kind: 'task-by-id' };
	}

	return source.job ? { job: source.job, kind: 'run', run: source.id } : { kind: 'gone' };
}

export interface BriefPart {
	text: string;
	strong?: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The headline under the greeting, with the live numbers as emphasised words. */
export function briefLine(todos: number, topics: number, needs = 0): BriefPart[] {
	const base: BriefPart[] =
		!todos && !topics
			? [{ text: 'You are all caught up.' }]
			: !topics
				? [
						{ text: 'You have ' },
						{ strong: true, text: plural(todos, 'to-do', 'to-dos') },
						{ text: ' waiting.' }
					]
				: !todos
					? [
							{ text: 'You have ' },
							{ strong: true, text: plural(topics, 'topic', 'topics') },
							{ text: ' to catch up on.' }
						]
					: [
							{ text: 'You have ' },
							{ strong: true, text: plural(todos, 'to-do', 'to-dos') },
							{ text: ' and ' },
							{ strong: true, text: plural(topics, 'topic', 'topics') },
							{ text: ' to catch up on.' }
						];

	if (!needs) return base;

	const urgent: BriefPart[] = [
		{ strong: true, text: plural(needs, 'urgent item', 'urgent items') },
		{ text: needs === 1 ? ' needs you.' : ' need you.' }
	];

	if (!todos && !topics) return urgent;

	return [...urgent, { text: ' ' }, ...base];
}

/** "Updated 2 minutes ago": how old what is on screen is. Times in milliseconds. */
export function updatedLabel(now: number, at: number | null): string {
	if (at === null) return 'Not updated yet';

	const seconds = Math.max(0, Math.round((now - at) / 1000));

	if (seconds < 45) return 'Updated just now';

	const minutes = Math.round(seconds / 60);

	if (minutes < 60) return `Updated ${plural(minutes, 'minute', 'minutes')} ago`;

	const hours = Math.round(minutes / 60);

	return hours < 36
		? `Updated ${plural(hours, 'hour', 'hours')} ago`
		: `Updated ${plural(Math.round(hours / 24), 'day', 'days')} ago`;
}

export interface CatchupPill {
	text: string;
	/** checking: a run is going now. updated: the text is the age of the last real run. plain: anything else. */
	state: 'checking' | 'updated' | 'plain';
}

/** The text on Home's refresh button. "Updated" is the finish time of the last REAL catch-up run, never the time the page reloaded. */
export function catchupPill(
	catchup: CatchupState | null,
	now: number,
	checking: boolean,
	reloadedAt: number | null
): CatchupPill {
	if (checking || catchup?.status === 'running') return { state: 'checking', text: 'Checking...' };

	if (!catchup) return { state: 'updated', text: updatedLabel(now, reloadedAt) };

	if (catchup.runAt === null) return { state: 'plain', text: 'Not checked yet' };

	return { state: 'updated', text: updatedLabel(now, catchup.runAt * 1000) };
}

export interface CatchupNotice {
	kind: 'waiting' | 'failed' | 'paused';
	text: string;
	/** the run whose own chat explains it (failed only) */
	runId: string | null;
	/** failed because of the model, which answers again: offer "Try again" (it runs what the person already approved) */
	retry?: boolean;
}

/** The one line under the headline when Catch me up needs the person or did not work. Null when all is well. */
export function catchupNotice(catchup: CatchupState | null): CatchupNotice | null {
	if (!catchup) return null;

	if (catchup.status === 'waiting')
		return { kind: 'waiting', runId: null, text: 'Catch me up is waiting for your OK' };

	if (catchup.status === 'failed')
		return {
			kind: 'failed',
			retry: catchup.retry === true ? true : undefined,
			runId: catchup.runId,
			text: catchup.reason || 'The last check did not work.'
		};

	if (catchup.status === 'paused')
		return { kind: 'paused', runId: null, text: catchup.reason || 'Catch me up is paused.' };

	return null;
}

/** The topics that still have something unread, newest first: what there is to catch up on. */
export const topicsToCatchUp = (updates: UpdateItem[]): Topic[] =>
	groupTopics(updates.filter((u) => !ABOUT_A_TASK.test(u.title))).filter((t) => t.unread > 0);

export interface SystemsHealth {
	/** one short label for each part that matters to chatting, with a dot colour */
	parts: { label: string; ok: boolean }[];
	/** plain words, only when something needs the person's attention */
	attention: string[];
	/** the dot beside the first attention line: pulsing grey while Margin retries the model, red otherwise */
	attentionDot: DotState;
	/** the one button under that line: restart (or start) the model after Margin stopped retrying; null when there is none */
	restart: 'restart' | 'start' | null;
}

/** The compact Systems row on Home: model and store always, the sandbox when it says why it is not running. */
export function systemsHealth(systems: SystemsState | null): SystemsHealth {
	if (!systems) return { attention: [], attentionDot: 'down', parts: [], restart: null };

	const model = modelHealthOf(systems.model);
	const parts = [
		{
			label:
				model === 'ok'
					? 'Model running'
					: model === 'failing'
						? 'Model running but failing'
						: model === 'loading'
							? 'Model loading'
							: 'Model stopped',
			ok: model === 'ok'
		},
		{ label: systems.store.running ? 'Store running' : 'Store stopped', ok: systems.store.running }
	];
	const attention: string[] = [];
	const retry = modelRetryLine(model, systems.model.retry);

	let restart: SystemsHealth['restart'] = null;

	if (retry) {
		attention.push(retry.text);

		if (retry.restart)
			restart = systems.model.actions.includes('restart')
				? 'restart'
				: systems.model.actions.includes('start')
					? 'start'
					: null;
	} else if (model === 'failing') attention.push(FAILING_HOME);
	else if (model === 'down') attention.push(DOWN_HOME);

	if (!systems.store.running)
		attention.push('The chat store is stopped, so chats, tasks and settings are not saved.');

	if (systems.controlsMissing)
		attention.push('The desktop app needs to be quit and opened again to control these parts.');

	if (!systems.sandbox.running && systems.sandbox.detail) {
		parts.push({ label: 'Sandbox off', ok: false });
		attention.push(`The sandbox is not running: ${systems.sandbox.detail}`);
	}

	return { attention, attentionDot: retry?.dot ?? 'down', parts, restart };
}
