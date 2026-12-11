import type { CatchupState, CatchupTopic } from '#lib/services/catchup.service.ts';
import type { SystemsState } from '#lib/services/systems.service.ts';
import type { UpdateItem } from '#lib/services/updates.service.ts';
import {
	briefLine,
	catchupNotice,
	catchupPill,
	forYouItems,
	greetingFor,
	groupTopics,
	systemsHealth,
	topicIcon,
	topicsToCatchUp,
	topicTarget,
	topicViews,
	updatedLabel
} from '#lib/utils/home-brief.ts';
import type { JobRow } from '#lib/utils/schedule-tool.ts';
import type { TaskRow } from '#lib/utils/task-tool.ts';
import { describe, expect, it } from 'vitest';

const task = (id: string, status: TaskRow['status'], extra: Partial<TaskRow> = {}): TaskRow => ({
	created: 1,
	createdBy: 'assistant',
	details: '',
	id,
	job: null,
	log: [],
	note: 'n',
	status,
	title: `Task ${id}`,
	updated: 1,
	...extra
});
const job = (
	id: string,
	extra: Partial<JobRow & { pausedByFailure?: boolean }> = {}
): JobRow & { pausedByFailure?: boolean } => ({
	approved: true,
	enabled: true,
	id,
	lastAnswer: '',
	lastRun: null,
	lastStatus: null,
	name: `Job ${id}`,
	nextRun: null,
	prompt: 'Check the mail',
	runs: 0,
	schedule: 'every day',
	...extra
});
const update = (id: string, time: number, extra: Partial<UpdateItem> = {}): UpdateItem => ({
	body: 'body',
	id,
	job: 'j-1',
	jobName: 'Email check',
	kind: 'report',
	read: false,
	time,
	title: 't',
	urgent: false,
	...extra
});

describe('greetingFor', () => {
	it('says a time of day and never a name', () => {
		expect(greetingFor(7)).toBe('Good morning');
		expect(greetingFor(13)).toBe('Good afternoon');
		expect(greetingFor(21)).toBe('Good evening');
		expect(greetingFor(2)).toBe('Good evening');
	});
});

describe('forYouItems', () => {
	it('lists reviews, inputs, approvals and failures, most urgent first, and nothing that is only on the list', () => {
		const items = forYouItems(
			[task('a', 'review'), task('b', 'input'), task('c', 'todo'), task('d', 'done')],
			[job('j1', { approved: false }), job('j2', { pausedByFailure: true }), job('j3')]
		);

		expect(items.map((i) => i.id)).toEqual(['task-b', 'task-a', 'job-j1', 'job-j2']);
		expect(items.map((i) => i.chip)).toEqual([
			'Needs your input',
			'Ready to review',
			'Needs your approval',
			'Failed 3 times'
		]);
		expect(items.find((i) => i.id === 'job-j2')?.tone).toBe('bad');
	});

	it('tolerates a store that is down', () => {
		expect(forYouItems(null, null)).toEqual([]);
	});
});

describe('groupTopics', () => {
	it('makes one topic for each job, with the unread count, the newest text, unread topics first', () => {
		const topics = groupTopics([
			update('u1', 10, { job: 'j-1', jobName: 'Email check', read: true }),
			update('u2', 30, { body: 'Rain at 5', job: 'j-2', jobName: 'Weather' }),
			update('u3', 20, { body: 'Dry', job: 'j-2', jobName: 'Weather' }),
			update('u4', 40, { job: 'j-1', jobName: 'Email check', read: true })
		]);

		expect(topics.map((t) => [t.job, t.count, t.summary])).toEqual([
			['j-2', 2, 'Rain at 5'],
			['j-1', 2, 'body']
		]);
		expect(topics[0].unread).toBe(2);
		expect(topics[1].unread).toBe(0);
		expect(topics[1].latest.id).toBe('u4');
	});

	it('picks the icon from the kind, a failure last', () => {
		expect(topicIcon('problem')).toBe('warning');
		expect(topicIcon('alert')).toBe('alert');
		expect(topicIcon('report')).toBe('report');
	});
});

describe('briefLine', () => {
	it('puts the live numbers in as emphasised words', () => {
		expect(briefLine(8, 4)).toEqual([
			{ text: 'You have ' },
			{ strong: true, text: '8 to-dos' },
			{ text: ' and ' },
			{ strong: true, text: '4 topics' },
			{ text: ' to catch up on.' }
		]);
		expect(
			briefLine(1, 1)
				.map((p) => p.text)
				.join('')
		).toBe('You have 1 to-do and 1 topic to catch up on.');
	});

	it('says what is true when one or both are zero', () => {
		expect(
			briefLine(0, 0)
				.map((p) => p.text)
				.join('')
		).toBe('You are all caught up.');
		expect(
			briefLine(2, 0)
				.map((p) => p.text)
				.join('')
		).toBe('You have 2 to-dos waiting.');
		expect(
			briefLine(0, 3)
				.map((p) => p.text)
				.join('')
		).toBe('You have 3 topics to catch up on.');
	});
});

describe('updatedLabel', () => {
	it('is plain about how old the data is', () => {
		const now = 1_000_000;

		expect(updatedLabel(now, now - 5_000)).toBe('Updated just now');
		expect(updatedLabel(now, now - 120_000)).toBe('Updated 2 minutes ago');
		expect(updatedLabel(now, now - 3_600_000 * 2)).toBe('Updated 2 hours ago');
		expect(updatedLabel(now, null)).toBe('Not updated yet');
	});
});

describe('topicsToCatchUp', () => {
	it('keeps only topics with something unread, and leaves out what the task list wrote about itself', () => {
		const topics = topicsToCatchUp([
			update('u1', 10, { job: 'j-1', read: true }),
			update('u2', 20, { job: 'j-2', jobName: 'Weather' }),
			update('u3', 30, {
				job: 'task',
				jobName: 'Tasks',
				title: 'Ready for your review: Draft reply'
			}),
			update('u4', 40, { job: 'task', jobName: 'Tasks', title: 'Needs your input: Which address?' })
		]);

		expect(topics.map((t) => t.job)).toEqual(['j-2']);
	});
});

describe('systemsHealth', () => {
	const part = (running: boolean, detail?: string) => ({ actions: [], detail, running });
	const state = (extra: Partial<SystemsState> = {}): SystemsState => ({
		controlsMissing: false,
		desktop: true,
		model: part(true),
		sandbox: part(true),
		search: part(false),
		store: part(true),
		traces: part(false),
		...extra
	});

	it('says nothing needs attention when the model and store run (traces and search being off is normal)', () => {
		expect(systemsHealth(state())).toEqual({
			attention: [],
			attentionDot: 'down',
			parts: [
				{ label: 'Model running', ok: true },
				{ label: 'Store running', ok: true }
			],
			restart: null
		});
	});

	it('says in plain words what is stopped', () => {
		const health = systemsHealth(
			state({
				controlsMissing: true,
				model: part(false),
				sandbox: part(false, 'Docker is not running'),
				store: part(false)
			})
		);

		expect(health.parts.map((p) => p.ok)).toEqual([false, false, false]);
		expect(health.attention).toHaveLength(4);
		expect(health.attention[0]).toContain('model is stopped');
		expect(health.attention[3]).toContain('Docker is not running');
	});

	it('shows nothing while the status is unknown', () => {
		expect(systemsHealth(null)).toEqual({
			attention: [],
			attentionDot: 'down',
			parts: [],
			restart: null
		});
	});
});

const topic = (id: string, extra: Partial<CatchupTopic> = {}): CatchupTopic => ({
	created: 1,
	id,
	seen: false,
	source: { id: 'u1', kind: 'update' },
	summary: `About ${id}`,
	title: `Topic ${id}`,
	...extra
});
const catchup = (extra: Partial<CatchupState> = {}): CatchupState => ({
	approved: true,
	enabled: true,
	jobId: 'j-ca7c4a00',
	nextRun: null,
	reason: '',
	runAt: 1000,
	runId: '1000000',
	schedule: 'every 2h',
	status: 'ok',
	todosAdded: 0,
	topics: [],
	version: 1,
	...extra
});

describe('topicViews with a catch-up', () => {
	it("shows the catch-up task's own topics that you have not opened, once it has really run", () => {
		const { fresh, views } = topicViews(
			catchup({
				topics: [
					topic('c-1'),
					topic('c-2', { seen: true }),
					topic('c-3', { source: { id: 't-1', kind: 'task' } })
				]
			}),
			[update('u9', 5)]
		);

		expect(fresh).toBe(true);
		expect(views.map((v) => v.key)).toEqual(['c-1', 'c-3']);
		expect(views.map((v) => v.icon)).toEqual(['report', 'alert']);
		expect(views[0].chip).toBe('New');
	});

	it('says "up to date" (no topics) when the catch-up ran and found nothing, even if old updates are unread', () => {
		expect(topicViews(catchup({ topics: [] }), [update('u9', 5)]).views).toEqual([]);
	});

	it('falls back to the update-derived topics, and calls nothing fresh, until a catch-up has ever run', () => {
		for (const state of [
			null,
			catchup({ runAt: null, status: 'never' }),
			catchup({ runAt: null, status: 'waiting' })
		]) {
			const { fresh, views } = topicViews(state, [
				update('u1', 10, { job: 'j-2', jobName: 'Weather' })
			]);

			expect(fresh).toBe(false);
			expect(views.map((v) => v.title)).toEqual(['Weather']);
			expect(views[0].chip).toBe('1 new');
		}
	});
});

describe('catchupPill', () => {
	const NOW = 10_000_000;

	it('is the finish time of the last real run, not the time the page reloaded', () => {
		expect(catchupPill(catchup({ runAt: (NOW - 5 * 60_000) / 1000 }), NOW, false, NOW).text).toBe(
			'Updated 5 minutes ago'
		);
		expect(
			catchupPill(catchup({ runAt: (NOW - 3 * 3_600_000) / 1000 }), NOW, false, NOW).text
		).toBe('Updated 3 hours ago');
	});

	it('says Checking... while it runs (a click, or the store says running) and "Not checked yet" before the first run', () => {
		expect(catchupPill(catchup(), NOW, true, NOW)).toEqual({
			state: 'checking',
			text: 'Checking...'
		});
		expect(catchupPill(catchup({ status: 'running' }), NOW, false, NOW).state).toBe('checking');
		expect(catchupPill(catchup({ runAt: null, status: 'never' }), NOW, false, NOW).text).toBe(
			'Not checked yet'
		);
	});

	it('keeps the old reload time only for a store that has no Catch me up', () => {
		expect(catchupPill(null, NOW, false, NOW - 120_000).text).toBe('Updated 2 minutes ago');
	});

	it('a failed run keeps showing the last good time', () => {
		expect(
			catchupPill(
				catchup({
					reason: 'The chat model is not running.',
					runAt: (NOW - 3_600_000) / 1000,
					status: 'failed'
				}),
				NOW,
				false,
				NOW
			).text
		).toBe('Updated 1 hour ago');
	});
});

describe('catchupNotice', () => {
	it('asks for the OK in plain words, with no run to open', () => {
		expect(catchupNotice(catchup({ status: 'waiting' }))).toEqual({
			kind: 'waiting',
			runId: null,
			text: 'Catch me up is waiting for your OK'
		});
	});

	it('gives a failure its plain reason and the run whose chat explains it', () => {
		expect(
			catchupNotice(
				catchup({ reason: 'The chat model is not running.', runId: '99', status: 'failed' })
			)
		).toEqual({ kind: 'failed', runId: '99', text: 'The chat model is not running.' });
	});

	it('says nothing when all is well, or the store has no Catch me up', () => {
		expect(catchupNotice(catchup())).toBeNull();
		expect(catchupNotice(null)).toBeNull();
	});
});

describe('topicTarget', () => {
	it('finds what a topic came from by its id, and says gone when it no longer exists', () => {
		expect(topicTarget({ id: 'u1', kind: 'update' }, [update('u1', 1)], [])).toMatchObject({
			item: { id: 'u1' },
			kind: 'update'
		});
		expect(topicTarget({ id: 't-1', kind: 'task' }, [], [task('t-1', 'review')])).toMatchObject({
			kind: 'task',
			task: { id: 't-1' }
		});
		expect(topicTarget({ id: '123', job: 'j-1', kind: 'run' }, [], [])).toEqual({
			job: 'j-1',
			kind: 'run',
			run: '123'
		});
		expect(topicTarget({ id: 'u-gone', kind: 'update' }, [update('u1', 1)], [])).toEqual({
			kind: 'gone'
		});
	});

	it('looks a task up by id when Home no longer holds it (Home reads only open tasks, so a task finished after catch-up ran is not in the snapshot)', () => {
		expect(topicTarget({ id: 't-done', kind: 'task' }, [], [task('t-1', 'review')])).toEqual({
			id: 't-done',
			kind: 'task-by-id'
		});
	});
});

describe('forYouItems and the built-in task', () => {
	it('does not list Catch me up as a job to approve: Home has its own line for that', () => {
		expect(
			forYouItems(
				[],
				[job('j-ca7c4a00', { approved: false, system: 'catchup' }), job('j2', { approved: false })]
			).map((i) => i.id)
		).toEqual(['job-j2']);
	});
});
